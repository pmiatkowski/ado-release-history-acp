import { z } from "zod";

export const choice = z.object({ id: z.string(), name: z.string() });
export const choices = z.array(choice);
export const sessionInfo = z.object({ organization: z.string().nullable() });
export const resourceId = z.uuid();
export const reportQuery = z.object({
  project: resourceId,
  repository: resourceId,
  branch: z.string().regex(/^refs\/heads\/.+$/),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  types: z.array(z.string().trim().min(1)).min(1),
}).refine((v) => v.startDate <= v.endDate, "Start date must not follow end date.");

export const prLink = z.object({
  id: z.number().int().positive(),
  author: z.string(),
  completed: z.iso.datetime(),
  url: z.url({ protocol: /^https$/ }),
});
const story = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  type: z.string(),
  state: z.string(),
  assignee: z.string().nullable(),
  url: z.url({ protocol: /^https$/ }),
  prs: z.array(prLink).min(1),
  latest: z.iso.datetime(),
});
export const reportData = z.object({
  completedCount: z.number().int().nonnegative(),
  withoutMatches: z.array(prLink),
  rows: z.array(story),
});

export type Choice = z.infer<typeof choice>;
export type ReportQuery = z.infer<typeof reportQuery>;
export type PrLink = z.infer<typeof prLink>;
export type Story = z.infer<typeof story>;
export type Report = z.infer<typeof reportData>;
