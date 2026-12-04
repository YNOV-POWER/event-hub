import { z } from "zod";
import { parseBody } from "../../http/parse-body.js";

/**
 * Optional metadata accepted on `POST /events/{id}/registrations` for compatibility with the Front
 * registration form (`CreateRegistrationRequest`), while also accepting an empty or `{}` body.
 * The registered `userId` always comes from the verified Bearer token, never from the body.
 */
export const createRegistrationBodySchema = z.strictObject({
  participantName: z.string().trim().min(2).max(80).optional(),
  email: z.string().trim().toLowerCase().email().max(254).optional(),
  notes: z.string().trim().max(300).optional(),
});

export type CreateRegistrationInput = z.infer<typeof createRegistrationBodySchema>;

export function parseCreateRegistrationBody(body: unknown): CreateRegistrationInput {
  if (body === undefined) {
    return {};
  }
  return parseBody(createRegistrationBodySchema, body);
}
