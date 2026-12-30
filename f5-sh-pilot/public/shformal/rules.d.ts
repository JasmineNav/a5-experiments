export type FeeFormat = 'two_decimals' | 'up_to_two_decimals';
export type Field = 'qualified' | 'A' | 'B' | 'C' | 'D';
export const fields: readonly Field[];
export const plans: readonly ('A' | 'B' | 'C' | 'D')[];
export const feeFormats: readonly FeeFormat[];
export function feeFilled(value: unknown, format?: FeeFormat): boolean;
export function planSelection(value: unknown): string[] | null;
export function filledState(answers: Partial<Record<Field, string>> | null | undefined, format?: FeeFormat): Record<Field, boolean>;
export function progressOf(stage: string, compute: Partial<Record<Field, string>> | null, transcription: Partial<Record<Field, string>> | null, format?: FeeFormat): {
  segments: number[]; value: number; submitted: boolean; means_correct: false;
};
