// Code shared by the web app (client + server) and the repo scripts.
// database.types.ts is generated from the local DB: `bun run db:types`.
export type { Database, Json, Tables, TablesInsert, TablesUpdate, Enums } from "./database.types";
import type { Enums } from "./database.types";

export type UserRole = Enums<"user_role">;
export type AttemptStatus = Enums<"attempt_status">;

/** One choice of a single-choice MCQ, as stored in questions.options. */
export type QuestionOption = { id: string; text: string };

export type { ExamQuestion, ExamSection, AttemptView, QuestionImage, MediaVariant, SectionMedia } from "./exam";
export { LOBBY_LEAD_SECONDS } from "./exam";
export { MAX_SYNC_BATCH } from "./sync";
export type { SyncEvent, SyncRequest, SyncResponse, SyncErrorCode, DeviceMode, DeviceStatus } from "./sync";
