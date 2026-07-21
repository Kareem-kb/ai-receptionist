import { z } from 'zod';

export const offerEligibilitySchema = z
  .object({
    payment_type: z.enum(['cash', 'self_pay']).optional(),
    insurance: z.boolean().optional(),
    minimum_price: z.number().nonnegative().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.insurance === true && value.payment_type !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['insurance'],
        message: 'Insurance-only offers cannot also require cash or self-pay.',
      });
    }
  });

export type OfferEligibility = z.infer<typeof offerEligibilitySchema>;
