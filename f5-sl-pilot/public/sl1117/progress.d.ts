export function progressOf(view: { stage: string; task: { notices: unknown[]; stage1: { select_count: number } }; order?: (number | null)[]; selected?: number[];
  records?: { values: Record<string, string> }[] | null; record_fields?: { key: string }[] }): { segments: number[]; value: number };
