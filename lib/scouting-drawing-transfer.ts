export type ScoutingDrawing = {
  image: string;
  schema: Record<string, unknown>;
  background?: string;
  includeInPdf?: boolean;
};

export type ScoutingDrawingInput = {
  title: string;
  image: string;
  schema?: Record<string, unknown>;
  background?: string;
};
