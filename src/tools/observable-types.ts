import { z } from "zod";

export const observableCreateDataTypeSchema = z
  .string()
  .min(1)
  .refine((value) => [...value].length <= 64, {
    message: "Observable data type must be at most 64 Unicode code points",
  })
  .regex(/^[^\p{White_Space}\p{Cc}\p{Cf}]+$/u);
