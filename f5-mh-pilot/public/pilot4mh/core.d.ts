// core.js 的类型声明（服务端与测试使用；浏览器直接加载 core.js）。
export interface MhEvent { id: string; session_id: string; seq: number; type: string; wall_ms: number; mono_ms: number; page_id: string; data: Record<string, any>; }
export const EVENT_TYPES: string[];
export const STAGES: string[];
export const ROUTE_MARKS: string[];
export const ROUTE_LABELS: Record<string, string>;
export const RESULTS: string[];
export const RESULT_LABELS: Record<string, string>;
export const CALC_END_LABELS: Record<string, string>;
export const PARTICIPANT_PATTERN: RegExp;
export function span(a: MhEvent | null | undefined, b: MhEvent | null | undefined): number | null;
export function sameClock(a: MhEvent | null | undefined, b: MhEvent | null | undefined): boolean;
export function eventProblem(e: unknown): string | null;
export function reduce(events: MhEvent[]): any;
export function formalNext(s: any): { kind: string; i?: number; reason?: string };
export function practiceNext(s: any): { kind: string; i?: number };
