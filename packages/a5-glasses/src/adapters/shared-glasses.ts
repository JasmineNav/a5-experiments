import {createHash} from 'node:crypto';
import {DisplayClient,DeviceRejection,NotSentError,cardStyleSupport,protocol,type ClientOptions,type DisplayEvent} from '@lab/glasses-display';
import {PreSendError} from '../contracts.ts';
import type {GlassesAdapter,GlassesEvent,GlassesRequest,GlassesReceipt,GlassesStatus,SendOptions} from '../contracts.ts';
export {protocol};
/** 默认允许的固定时长：11000 为当前实验值，8500 兼容旧快照与 confirm_until_ack 的协议占位值。 */
export const defaultDisplayDurationsMs:readonly number[]=Object.freeze([8500,11000]);
export interface SharedAdapterOptions extends ClientOptions {
  /** 发送前允许的固定时长（毫秒）。不传用默认值；仍须落在显示端声明的 text_duration_ms 范围内。 */
  durationsMs?:readonly number[];
  /** 可选：改用设备端卡片（glasses-display 2.4.0 show_card）。默认不传，仍走 show_text。 */
  card?:CardOption|null;
}
/** 设备端卡片样式（字体打包在显示端 APK 内）。A5 刺激只有正文，标题由配置给定，每条相同。 */
export interface CardOption { style_id:'act_card_f0_revised'; title:string }
/** A5_CARD_STYLE=act_card_f0_revised 时启用（同时必须给 A5_CARD_TITLE）；不设、空、off 或 show_text 都是默认的 show_text。 */
export function cardOptionFromEnv(env:Record<string,string|undefined>=process.env):CardOption|null{
  const style=env.A5_CARD_STYLE?.trim();
  if(!style||style==='off'||style==='show_text')return null;
  if(style!=='act_card_f0_revised')throw new Error(`A5_CARD_STYLE 只能是 act_card_f0_revised 或 show_text（收到 ${style}）。`);
  const title=env.A5_CARD_TITLE?.trim();
  if(!title||/[\r\n]/.test(title)||[...title].length>200)throw new Error('A5_CARD_STYLE=act_card_f0_revised 需要 A5_CARD_TITLE（卡片标题：单行、非空、不超过 200 字）。');
  return {style_id:style,title};
}
/** 实验模式保留在 A5；共享层只收通用显示/音调。 */
/** A5 模式到显示端 display_mode：confirm_until_ack 原样；tone_timed_confirmable → timed_confirmable（满时长自动隐藏，也接受提前 confirm）；其余为 timed。 */
export function baseDisplayMode(mode:GlassesRequest['display_mode']):'timed'|'confirm_until_ack'|'timed_confirmable'{return mode==='confirm_until_ack'?'confirm_until_ack':mode==='tone_timed_confirmable'?'timed_confirmable':'timed';}
const toned=(mode:GlassesRequest['display_mode'])=>mode==='tone_8500'||mode==='tone_timed_confirmable';
export function displayPayload(request:GlassesRequest){return {...request,display_mode:baseDisplayMode(request.display_mode),...(toned(request.display_mode)?{tone:{preset:'notification',duration_ms:983,volume:1}}:{})};}
/** show_card 载荷：显示参数同 show_text，正文=刺激文字，不带 text 字段。 */
export function cardPayload(request:GlassesRequest,card:CardOption){const {text,...rest}=displayPayload(request);return {...rest,style_id:card.style_id,title:card.title,body:text};}
export class SharedGlassesAdapter implements GlassesAdapter {
  private client?:DisplayClient;
  private route:string;
  private readonly options:ClientOptions;
  readonly durationsMs:readonly number[];
  /** null：默认 show_text；否则每条刺激用 show_card 呈现（正文=刺激文字）。 */
  readonly card:CardOption|null;
  private polling?:Promise<void>;
  constructor(serial:string,options:SharedAdapterOptions={}){
    if(serial&&!/^[A-Za-z0-9_.:\[\]-]{1,128}$/.test(serial))throw new Error('A5_GLASSES_SERIAL 无效。');
    const {durationsMs,card,...client}=options;
    if(card&&(card.style_id!=='act_card_f0_revised'||!card.title.trim()||/[\r\n]/.test(card.title)))throw new Error('卡片样式配置无效。');
    this.card=card?Object.freeze({...card}):null;
    if(durationsMs!==undefined&&(!durationsMs.length||durationsMs.some(v=>!Number.isInteger(v)||v<=0)))throw new Error('显示时长配置必须是正整数毫秒列表。');
    this.durationsMs=Object.freeze([...(durationsMs??defaultDisplayDurationsMs)]);
    this.route=serial;this.options=client;if(serial)this.client=new DisplayClient(serial,client);
  }
  getStatus():GlassesStatus{return this.client?.getStatus()??{source:'device',connected:false,ready:false,route:this.route,error:'device_serial_missing',protocol};}
  async probe(){await this.client?.probe();}
  async reconnect(){await this.polling;await this.client?.reconnect();}
  /** 对象身份不变，Engine 与服务退出始终持有同一适配器；共享客户端保留账本游标。 */
  async setRoute(serial:string,identity:'adb'|'hardware'=this.options.identity??'adb'){
    await this.polling;
    if(this.client&&identity===(this.options.identity??'adb'))await this.client.setRoute(serial);
    else {await this.client?.close();this.options.identity=identity;this.client=new DisplayClient(serial,this.options);await this.client.probe();}
    this.route=serial;
  }
  /** 卡片模式下显示端能否画该样式（有 show_card、声明样式、APK 打包字体）；show_text 模式返回 null。 */
  cardSupport(){if(!this.card)return null;const s=this.getStatus();return {style_id:this.card.style_id,...(s.connected?cardStyleSupport(s.capabilities,this.card.style_id):{supported:false,reason:'device_not_connected'})};}
  async clockSample(){if(!this.client)throw new Error('device_serial_missing');return this.client.clockSample();}
  /** 本地校验失败抛 PreSendError（确定未发出）；写入线路后的结果都以回执返回，绝不重发。 */
  async send(request:GlassesRequest,options:SendOptions={}):Promise<GlassesReceipt>{
    const state=this.getStatus(),t_send=new Date().toISOString();
    if(request.device_id!==state.device_id)throw new PreSendError('device_binding_mismatch');
    if(!request.text.trim()||Buffer.byteLength(request.text)>16000||!this.durationsMs.includes(request.duration_ms))throw new PreSendError('device_invalid_stimulus');
    const caps=state.capabilities;
    if(!caps||!caps.commands.includes('show_text')||!caps.display_modes.includes(baseDisplayMode(request.display_mode))||request.duration_ms<caps.text_duration_ms.min||request.duration_ms>caps.text_duration_ms.max||toned(request.display_mode)&&(!caps.tone||!caps.tone_presets?.includes('notification')))throw new PreSendError('device_capability_missing');
    if(this.card){
      // 不回退 show_text：显示端不能画卡片（旧 APK、字体缺失）就在发送前拒绝。
      const support=cardStyleSupport(caps,this.card.style_id);if(!support.supported)throw new PreSendError(support.reason??'device_capability_missing');
      if(Buffer.byteLength(request.text)>15000)throw new PreSendError('device_invalid_stimulus');
    }
    let evidence:unknown;
    const receipt=(status:GlassesReceipt['status'],error:string|null,extra:Partial<GlassesReceipt>={}):GlassesReceipt=>({request_id:request.request_id,device_id:request.device_id,source:'device',status,t_send,t_ack:null,t_display:null,t_hide:null,display_time_source:'unavailable',error,evidence,...extra});
    try{
      if(!this.client)throw new NotSentError('device_disconnected');
      const card=this.card;
      const reply=card?await this.client.call('show_card',cardPayload(request,card),options):await this.client.call('show_text',displayPayload(request),options);evidence=reply;
      if(reply.request_id!==request.request_id)throw new Error('device_request_id_mismatch');
      // show_card 的 text_sha256 按「标题\n正文」计算；双眼 layout 都须是所请求的样式。
      if(reply.text_sha256!==createHash('sha256').update(card?`${card.title}\n${request.text}`:request.text).digest('hex'))throw new Error('device_text_integrity_mismatch');
      if(card){const l=reply.layout as {left?:{style_id?:unknown};right?:{style_id?:unknown}}|undefined;if(l?.left?.style_id!==card.style_id||l?.right?.style_id!==card.style_id)throw new Error('device_card_receipt_mismatch');}
      return receipt('accepted',null,{t_ack:new Date().toISOString()});
    }catch(error){
      const reason=error instanceof Error?error.message:String(error);
      if(error instanceof NotSentError)return receipt('not_sent',reason);
      if(error instanceof DeviceRejection)return receipt('failed',reason,{evidence:error.evidence});
      return receipt(reason==='device_text_integrity_mismatch'?'failed':'unacknowledged',reason);
    }
  }
  private async control(command:string,request:{request_id:string;device_id?:string}){
    if(request.device_id!==this.getStatus().device_id)throw new Error('device_binding_mismatch');
    if(!this.client)throw new Error('device_disconnected');const reply=await this.client.call(command,request);
    if(reply.request_id!==request.request_id)throw new Error(`device_${command}_identity_mismatch`);
  }
  confirm(request:{request_id:string;device_id?:string}){return this.control('confirm',request);}
  cancel(request:{request_id:string;device_id?:string}){return this.control('cancel',request);}
  async pollEvents(receive:(event:GlassesEvent)=>void){
    if(this.polling)return this.polling;
    this.polling=(async()=>{await this.client?.pollEvents((e:DisplayEvent)=>receive((e.display_mode==='timed_confirmable'&&e.tone?{...e,display_mode:'tone_timed_confirmable'}:e.display_mode==='timed'||e.display_mode==='timed_confirmable'?{...e,display_mode:e.tone?'tone_8500':'legacy_8500'}:e) as unknown as GlassesEvent));})();
    try{await this.polling;}finally{this.polling=undefined;}
  }
  async close(){await this.client?.close();await this.polling;}
}
