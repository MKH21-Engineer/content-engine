import { UnsafeUrlError } from "../extract/url-guard";
import { FetchError } from "../extract/safe-fetch";
import { UnreadablePageError } from "../extract/page";
import { DuplicateSourceError, TopicNotFoundError } from "./add-source";
import { describeAiError } from "../ai/errors";
import { PublishBlockedError, PublishJobNotFoundError } from "../publishing/errors";
import { ApprovalBlockedError, ArticleLockedError, ArticleNotFoundError, EditError, NoClaimsError, NoOutlineError, StaleDraftError } from "../articles/errors";

/** Maps known intake failures to an HTTP status and a message that is safe to show the editor. */
export function describeIntakeError(err: unknown): { status: number; message: string } | null {
  if (err instanceof UnsafeUrlError) return { status: 400, message: err.message };
  if (err instanceof DuplicateSourceError) return { status: 409, message: err.message };
  if (err instanceof TopicNotFoundError) return { status: 404, message: err.message };
  if (err instanceof FetchError || err instanceof UnreadablePageError) return { status: 422, message: err.message };
  if (err instanceof ArticleNotFoundError) return { status: 404, message: err.message };
  if (err instanceof PublishBlockedError) return { status: 409, message: err.message };
  if (err instanceof PublishJobNotFoundError) return { status: 404, message: err.message };
  if (err instanceof EditError) return { status: 400, message: err.message };
  if (err instanceof StaleDraftError || err instanceof ApprovalBlockedError) return { status: 409, message: err.message };
  if (err instanceof NoClaimsError || err instanceof NoOutlineError || err instanceof ArticleLockedError) return { status: 409, message: err.message };
  return describeAiError(err);
}
