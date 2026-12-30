import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { randomBytes, randomInt } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const id = process.argv[2]
if (!id || !/^[\w.:-]+$/.test(id)) process.exit(1)
const addresses = Object.values(networkInterfaces()).flat().filter(i =>
  i.family === 'IPv4' && !i.internal && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address))
addresses.sort((a,b) => Number(b.address.startsWith('192.168.'))-Number(a.address.startsWith('192.168.')))
const net = addresses[0]
if (!net) process.exit(1)
const pin = String(randomInt(10000000,100000000))
const token = randomBytes(32).toString('hex')
const controls=new Map(readFileSync(new URL('controls.tsv',import.meta.url),'utf8').trim().split(/\r?\n/).map(row=>{
  const [id,label,command]=row.split('\t')
  return [id,{label,args:command.split(' ')}]
}).filter(([id])=>!['camera','focus'].includes(id)))
const page = readFileSync(new URL('tablet.html', import.meta.url),'utf8').replace('/*KEYS*/',JSON.stringify([...controls].map(([id,c])=>[id,c.label])))
let enabled=false, status='', last=0, pending, acting=false, attempts=0, until=0
createInterface({input:process.stdin}).on('line', line=>{
  const [flag,data]=line.trim().split(' ')
  enabled=flag==='1'
  status=Buffer.from(data||'', 'base64').toString('utf8')
  last=Date.now()
}).on('close',()=>process.exit(0))
const allowed=()=>enabled && Date.now()-last<10000
const run=async args=>(await promisify(execFile)(process.env.ADB||'adb',['-s',id,...args],
  {timeout:5000,maxBuffer:5000000,encoding:'buffer',windowsHide:true})).stdout
const ipNum=ip=>ip.split('.').reduce((v,n)=>(v<<8)+Number(n),0)
const host=net.address+':5286'
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Frame-Options','DENY')
  res.setHeader('X-Content-Type-Options','nosniff')
  const send=(code,data='',mime='text/plain; charset=utf-8')=>{
    res.writeHead(code,{'Content-Type':mime});res.end(data)
  }
  try {
    if(req.headers.host!==host || ((ipNum(req.socket.remoteAddress)^ipNum(net.address))&ipNum(net.netmask))!==0 ||
       (req.headers.origin && req.headers.origin!=='http://'+host))return send(403)
    if(req.url==='/'&&req.method==='GET')return send(200,page,'text/html; charset=utf-8')
    if(req.url==='/pair'&&req.method==='POST'){
      if(Date.now()>until){attempts=0;until=Date.now()+60000}
      if(++attempts>8)return send(429)
      return req.headers['x-pin']===pin?send(200,token):send(401)
    }
    if(req.headers.authorization!=='Bearer '+token)return send(401)
    if(req.url==='/status')return send(200,JSON.stringify({status,enabled:allowed()}),'application/json')
    if(req.url==='/frame'&&req.method==='GET'){
      if(Date.now()-last>15000)return send(503)
      pending??=run(['exec-out','screencap','-p']).finally(()=>{pending=null})
      return send(200,await pending,'image/png')
    }
    if(req.url==='/action'&&req.method==='POST'){
      if(!allowed()||acting)return send(403)
      const action=req.headers['x-gesture']||''
      let args
      if(controls.has(action))args=controls.get(action).args
      else{
        const a=action.split(',').map(Number)
        if(a.length!==5||a.some((x,i)=>!Number.isInteger(x)||x<0||x>=[1280,480,1280,480,1501][i]))return send(400)
        args=a[4]===0?['input','tap',...a.slice(0,2)]:['input','swipe',...a]
      }
      acting=true
      try{await run(['shell',...args.map(String)])}finally{acting=false}
      return send(204)
    }
    send(404)
  }catch{send(503)}
})
server.requestTimeout=8000
server.headersTimeout=6000
server.on('error',()=>process.exit(1))
server.listen(5286,net.address,()=>console.log('http://'+host+'|'+pin))
