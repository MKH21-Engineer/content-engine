import { z } from "zod";

export const outlineSectionSchema = z.object({
  heading: z.string().trim().min(1).max(200),
  purpose: z.string().trim().max(500).default(""),
  claimKeys: z.array(z.string()).max(40).default([]),
  experiencePrompt: z.string().trim().max(400).optional(),
});

export const outlineSchema = z.object({
  title: z.string().trim().min(1).max(200),
  angle: z.string().trim().max(500).default(""),
  sections: z.array(outlineSectionSchema).min(1).max(8),
});

export const blockSchema = z.object({
  kind: z.enum(["fact", "voice", "experience"]),
  text: z.string().trim().min(1).max(1500),
  cites: z.array(z.string()).max(10).default([]),
});

export const draftSchema = z.object({
  title: z.string().trim().min(1).max(200),
  sections: z
    .array(z.object({ heading: z.string().trim().min(1).max(200), blocks: z.array(blockSchema).min(1).max(20) }))
    .min(1)
    .max(8),
});
