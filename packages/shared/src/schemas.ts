import { z } from 'zod';

export const loginSchema = z.object({
  username: z.string().trim().min(1, 'Username is required').max(64),
  password: z.string().min(1, 'Password is required').max(128),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(2, 'Username must be at least 2 characters')
    .max(50)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Username can only contain letters, numbers, dots, underscores, and hyphens'),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  displayName: z.string().trim().min(1, 'Display name is required').max(100),
  role: z.enum(['admin', 'kiosk']),
  /** Regions a kiosk user may access. Required (at least one) for kiosk users; ignored for admins. */
  regionIds: z.array(z.number().int().positive()).max(500).optional().default([]),
  isActive: z.boolean().optional().default(true),
}).superRefine((data, ctx) => {
  if (data.role === 'kiosk' && data.regionIds.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Select at least one region for a kiosk user',
      path: ['regionIds'],
    });
  }
});

export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z.object({
  displayName: z.string().trim().min(1).max(100).optional(),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128).optional(),
  role: z.enum(['admin', 'kiosk']).optional(),
  regionIds: z.array(z.number().int().positive()).max(500).optional(),
  isActive: z.boolean().optional(),
});

export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const regionSchema = z.object({
  name: z.string().trim().min(1, 'Region name is required').max(80),
  isActive: z.boolean().optional().default(true),
});

export type RegionInput = z.infer<typeof regionSchema>;

export const updateRegionSchema = z.object({
  name: z.string().trim().min(1, 'Region name is required').max(80).optional(),
  isActive: z.boolean().optional(),
});

export type UpdateRegionInput = z.infer<typeof updateRegionSchema>;

export const kidInfoSchema = z.object({
  name: z.string().trim().max(120).default(''),
  ageBracket: z.string().trim().max(40).default(''),
});

export const otherPersonSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  relation: z.string().trim().min(1, 'Relation is required').max(60),
  age: z
    .number({ error: 'Age is required' })
    .int('Age must be a whole number')
    .min(0, 'Age cannot be negative')
    .max(120, 'Age must be 120 or less'),
});

export const createWalkInSchema = z.object({
  empId: z.string().trim().min(1, 'Employee ID is required').max(40),
  name: z.string().trim().min(1, 'Employee name is required').max(150),
  cluster: z.string().trim().min(1, 'Region is required').max(80),
});

export type CreateWalkInInput = z.infer<typeof createWalkInSchema>;

export const updateEmployeeSchema = z.object({
  name: z.string().trim().min(1).max(150).optional(),
  cluster: z.string().trim().min(1).max(80).optional(),
  eligibility: z.enum(['Eligible', 'Not Eligible']).optional(),
  eligibleChildrenCount: z.number().int().min(0).max(3).optional(),
  expectedCount: z.number().int().min(0).max(10).optional(),
  kids: z.array(kidInfoSchema).max(3).optional(),
});

export type UpdateEmployeeInput = z.infer<typeof updateEmployeeSchema>;

export const saveAttendanceSchema = z
  .object({
    employee: z.boolean().default(false),
    spouse: z.boolean().default(false),
    kid1: z.boolean().default(false),
    kid2: z.boolean().default(false),
    kid3: z.boolean().default(false),
    kidNames: z
      .object({
        kid1: z.string().trim().max(120).optional(),
        kid2: z.string().trim().max(120).optional(),
        kid3: z.string().trim().max(120).optional(),
      })
      .optional()
      .default({}),
    others: z.array(otherPersonSchema).max(20).optional().default([]),
    expectedVersion: z.number().int().min(0).nullable().optional(),
    forceOverwrite: z.boolean().optional().default(false),
    /** Kiosk region at which a REGION_CHANGE check-in happens (required only when the kiosk has several regions). */
    checkedInRegion: z.string().trim().min(1).max(80).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.kid1 && !data.kidNames?.kid1?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Name is required when Child 1 is marked present',
        path: ['kidNames', 'kid1'],
      });
    }
    if (data.kid2 && !data.kidNames?.kid2?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Name is required when Child 2 is marked present',
        path: ['kidNames', 'kid2'],
      });
    }
    if (data.kid3 && !data.kidNames?.kid3?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Name is required when Child 3 is marked present',
        path: ['kidNames', 'kid3'],
      });
    }
    // An empty selection is allowed: it resets (removes) the attendance record.
  });

export type SaveAttendanceInput = z.infer<typeof saveAttendanceSchema>;

export const importCommitSchema = z.object({
  previewId: z.string().min(1, 'Preview ID is required'),
  mode: z.enum(['merge', 'replace']),
});

export type ImportCommitInput = z.infer<typeof importCommitSchema>;

export const resetTargetsSchema = z.object({
  attendance: z.boolean().default(false),
  employees: z.boolean().default(false),
  kioskUsersAndRegions: z.boolean().default(false),
  auditLogs: z.boolean().default(false),
  everything: z.boolean().default(false),
});

export type ResetTargets = z.infer<typeof resetTargetsSchema>;

export function resolveResetTargets(raw: Partial<ResetTargets>): ResetTargets {
  const everything = Boolean(raw.everything);
  const kioskUsersAndRegions = everything || Boolean(raw.kioskUsersAndRegions);
  const employees = kioskUsersAndRegions || Boolean(raw.employees);
  const attendance = employees || Boolean(raw.attendance);
  const auditLogs = everything || Boolean(raw.auditLogs);

  return {
    attendance,
    employees,
    kioskUsersAndRegions,
    auditLogs,
    everything,
  };
}

export const resetEventSchema = z
  .object({
    mode: z.enum(['attendance_only', 'full_event']).optional(),
    targets: resetTargetsSchema.optional(),
    confirmation: z.literal('RESET', {
      message: 'Type RESET to confirm this action',
    }),
  })
  .superRefine((data, ctx) => {
    if (!data.mode && !data.targets) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Select at least one reset target',
        path: ['targets'],
      });
      return;
    }
    if (data.targets) {
      const resolved = resolveResetTargets(data.targets);
      if (
        !resolved.attendance &&
        !resolved.employees &&
        !resolved.kioskUsersAndRegions &&
        !resolved.auditLogs &&
        !resolved.everything
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Select at least one item to reset',
          path: ['targets'],
        });
      }
    }
  });

export type ResetEventInput = z.infer<typeof resetEventSchema>;
