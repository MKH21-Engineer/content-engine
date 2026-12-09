import { z } from "zod";
import { pillarEnum, topicStatusEnum, sourceTypeEnum, verificationStatusEnum } from "./db/schema";

export const pillarSchema = z.enum(pillarEnum.enumValues);
export const topicStatusSchema = z.enum(topicStatusEnum.enumValues);
export const sourceTypeSchema = z.enum(sourceTypeEnum.enumValues);
export const verificationSchema = z.enum(verificationStatusEnum.enumValues);

const optionalText = (max: number) => z.string().trim().max(max).transform((s) => s || null).nullish();

export const createTopicSchema = z.object({
  title: z.string().trim().min(3, "Give the topic a title (at least 3 characters).").max(200),
  pillar: pillarSchema,
  queryIntent: optionalText(300),
  rationale: optionalText(2000),
  targetAudience: optionalText(300),
  priority: z.coerce.number().int().min(0).max(100).default(0),
});

export const updateTopicSchema = createTopicSchema.partial().extend({ status: topicStatusSchema.optional() });

export const claimSchema = z.object({
  claim: z.string().trim().min(1).max(600),
  quote: z.string().trim().max(300).optional(),
});

export const createSourceSchema = z.object({
  topicId: z.uuid(),
  url: z.string().trim().min(1).max(2000),
  fetch: z.boolean().default(true),
});

export const updateSourceSchema = z.object({
  title: optionalText(300),
  publisher: optionalText(200),
  publishedDate: z.iso.date().nullish(),
  sourceType: sourceTypeSchema.optional(),
  verificationStatus: verificationSchema.optional(),
  extractedClaims: z.array(claimSchema).max(60).optional(),
});

export const idSchema = z.uuid();
