export type Track = {
  id: string;
  title: string;
  url: string;
  durationSeconds: number;
  requestedByUserId: string;
  requestedByName: string;
};

export type EnqueueResult =
  | { status: "playing"; track: Track }
  | { status: "queued"; track: Track; position: number };

export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserFacingError";
  }
}
