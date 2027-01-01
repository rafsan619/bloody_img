export type Kind = 'jpeg' | 'png' | 'webp';
export type Settings = { format: 'same' | Kind; quality: number; maxEdge: number | null };
export type Limits = { maxPixels: number; maxBytes: number };
export type Stage = 'reading' | 'opening' | 'resizing' | 'saving';
export type Note = 'kept' | 'animated-kept' | 'looks-like-photo' | 'looks-like-clear-photo' | 'bigger-than-original';
export type FailCode =
  | 'unsupported' | 'heic' | 'avif' | 'damaged' | 'too-many-pixels' | 'too-many-bytes'
  | 'unreadable' | 'webp-too-long' | 'jpeg-too-long' | 'out-of-memory' | 'crashed' | 'timed-out';
export type FailDetail = { megapixels?: number };
export type Result = { bytes: Uint8Array; kind: Kind; width: number; height: number; notes: Note[] };
export type JobEvents = {
  onStage(id: number, s: Stage): void;
  onDone(id: number, r: Result): void;
  onFail(id: number, code: FailCode, detail?: FailDetail): void;
};
