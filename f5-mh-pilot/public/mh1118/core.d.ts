// core.js 的类型声明（服务端与测试使用；浏览器直接加载 core.js）。
export interface MhEvent { id: string; session_id: string; seq: number; type: string; wall_ms: number; mono_ms: number; page_id: string; data: Record<string, any>; }
export interface TaskCondition { task_id: string; code: string; type: 'N' | 'A'; timing: 'T0' | 'T1' | 'T2'; message_id: string; text: string }
export type Trigger = { status: 'pending' } | { status: 'triggered'; event: MhEvent } | { status: 'not_triggered'; event: MhEvent | null; reasons: string[] };
export const EVENT_TYPES: string[];
export const STAGES: string[];
export const ROUTE_MARKS: string[];
export const ROUTE_LABELS: Record<string, string>;
export const RESULTS: string[];
export const RESULT_LABELS: Record<string, string>;
export const CALC_END_LABELS: Record<string, string>;
export const TIMINGS: string[];
export const PRESENTED_STATUSES: string[];
export const PARTICIPANT_PATTERN: RegExp;
export function span(a: MhEvent | null | undefined, b: MhEvent | null | undefined): number | null;
export function sameClock(a: MhEvent | null | undefined, b: MhEvent | null | undefined): boolean;
export function parseCondition(code: string): { type: 'N' | 'A'; timing: 'T0' | 'T1' | 'T2' } | null;
export function groupOf(content: any, participant: string): { id: string; participants: string[]; tasks: string[] } | null;
export function tasksFor(content: any, participant: string): any[];
export function conditionsFor(content: any, participant: string): TaskCondition[] | null;
export function eventProblem(e: unknown): string | null;
export function reduce(events: MhEvent[]): any;
export function scaleStep(t: any): 'comprehension' | 'interference' | 'workload' | 'complete' | null;
export function messageTrigger(events: MhEvent[], taskIndex: number, timing: string): Trigger;
export function formalNext(t: any): { kind: string; i?: number; reason?: string };
export function practiceNext(s: any): { kind: string; i?: number };
export function clipId(kind: 'practice' | 'formal', taskId: string | null, no: string): string;
export function nextDelay(now: number, audioEndAt: number | null, markAt: number, gap: number): number;
