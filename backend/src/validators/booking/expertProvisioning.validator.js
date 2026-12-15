import { z } from "zod";

import {
    secureInputSchema
} from "../../utils/booking/secureInput.js";


export const provisionExpertSchema = secureInputSchema(
    z.strictObject({

        grantId: z.uuid(),

        confirmation: z.literal(true)

    })
);