// core.js 的类型声明（服务端与测试使用；浏览器直接加载 core.js）。
export interface MlEvent { id: string; session_id: string; seq: number; type: string; wall_ms: number; mono_ms: number; page_id: string; data: Record<string, any>; }
export interface TaskCondition { task_id: string; code: string; type: 'N' | 'A'; timing: 'T0' | 'T1' | 'T2'; message_id: string; text: string }
export type Trigger = { status: 'pending' } | { status: 'triggered'; event: MlEvent } | { status: 'not_triggered'; event: MlEvent | null; reasons: string[] };
export interface Position { segment: string; segment_label: string; last_landmark: { key: string; label: string; segment: string | null; elapsed_ms: number | null } | null; since_landmark_ms: number | null }
export const EVENT_TYPES: string[];
export const STAGES: string[];
export const ROUTE_MARKS: string[];
export const ROUTE_LABELS: Record<string, string>;
export const SEGMENTS: string[];
export const SEGMENT_LABELS: Record<string, string>;
export const TIMINGS: string[];
export const PRESENTED_STATUSES: string[];
export const PARTICIPANT_PATTERN: RegExp;
export const T0_EARLY_TOLERANCE_MS: number;
export function t2PointLabel(site: { tasks: Record<string, { t2_point: { label: string } }> }, taskId: string): string;
export function span(a: { page_id: string; mono_ms: number; wall_ms: number } | null | undefined, b: { page_id: string; mono_ms: number; wall_ms: number } | null | undefined): number | null;
export function sameClock(a: MlEvent | null | undefined, b: MlEvent | null | undefined): boolean;
export function parseCondition(code: string): { type: 'N' | 'A'; timing: 'T0' | 'T1' | 'T2' } | null;
export function groupOf(content: any, participant: string): { id: string; participants: string[]; tasks: string[] } | null;
export function tasksFor(content: any, participant: string): any[];
export function conditionsFor(content: any, participant: string): TaskCondition[] | null;
export function eventProblem(e: unknown): string | null;
export function recordsReadDone(content: { presentation?: { participant_action: string } }): boolean;
export function readDoneRequestId(s: any, t: any): string | null;
export function canRecordReadDone(s: any, t: any, message: {request_id: string; source: string | null; showing: boolean; remaining_ms: number | null; device_events?: {kind: string}[]} | null, statusAgeMs: number): boolean;
export function activeMs(f: any, at: { page_id: string; mono_ms: number; wall_ms: number; seq: number } | null | undefined): number | null;
export function reduce(events: MlEvent[]): any;
export function scaleStep(t: any): 'comprehension' | 'interference' | 'workload' | 'complete' | null;
export function positionAt(s: any, t: any, e: MlEvent | null | undefined): Position | null;
export function manualT0(content: { timing: { t0_max_defer_ms?: number } }): boolean;
export function t0Prompt(s: any, t: any, now: { page_id: string; mono_ms: number; wall_ms: number; seq: number }): { reason: string | null; waitingMs: number } | null;
export interface T0MessageFields { due_active_ms?: number; due_elapsed_ms?: number | null; due_wall_utc?: string | null; sent_active_ms?: number | null; defer_ms?: number | null; stair_deferred?: boolean | null }
export function t0MessageFields(content: any, t: any): T0MessageFields;
export function triggerType(e: MlEvent | null | undefined): string | null;
export function messageTrigger(events: MlEvent[], taskIndex: number, timing: string): Trigger;
export function t0Wait(s: any, t: any, now: { page_id: string; mono_ms: number; wall_ms: number; seq: number }): number | null;
