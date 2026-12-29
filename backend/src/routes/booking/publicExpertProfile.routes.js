import express from "express";
import rateLimit from "express-rate-limit";

import { z } from "zod";

import AppError from "../../utils/AppError.js";

import {
    WORKSHOP_CONFIG
} from "../../config/booking/workshop.config.js";

import {
    listPublicExpertProfiles,
    findPublicExpertProfile
} from "../../models/booking/publicExpertProfile.model.js";

import {
    getPublicExpertAvailability
} from "../../models/booking/publicExpertAvailability.model.js";


const router = express.Router();


const publicLimiter = rateLimit({

    windowMs: 60 * 1000,

    limit: 90,

    standardHeaders: "draft-7",

    legacyHeaders: false,

    message: {
        status: "fail",
        message: "Too many requests. Please try again later."
    }

});


const discoverySchema = z.object({

    page: z.coerce.number()
        .int()
        .min(1)
        .max(10000)
        .default(1),

    limit: z.coerce.number()
        .int()
        .min(1)
        .max(50)
        .default(20),

    search: z.string()
        .trim()
        .min(1)
        .max(100)
        .optional(),

    category: z.string()
        .trim()
        .min(1)
        .max(100)
        .optional(),

    city: z.string()
        .trim()
        .min(1)
        .max(100)
        .optional(),

    language: z.string()
        .trim()
        .min(1)
        .max(50)
        .optional()

}).strict();


const expertIdSchema = z.string().uuid();


const validateExpertId = value => {

    const validation = expertIdSchema.safeParse(value);

    if (!validation.success) {

        throw new AppError(
            "Invalid expert identifier",
            400
        );

    }

    return validation.data;

};


const rejectQueryParameters = query => {

    if (Object.keys(query).length) {

        throw new AppError(
            "Unexpected query parameters",
            400
        );

    }

};


router.use(publicLimiter);


router.use((req, res, next) => {

    res.setHeader("Cache-Control", "no-store");

    res.setHeader(
        "X-Content-Type-Options",
        "nosniff"
    );

    next();

});


router.get("/config", (req, res, next) => {

    try {

        rejectQueryParameters(req.query);

        return res.json({

            status: "success",

            data: WORKSHOP_CONFIG

        });

    } catch (error) {

        next(error);

    }

});


router.get("/", async (req, res, next) => {

    try {

        const validation =
            discoverySchema.safeParse(req.query);

        if (!validation.success) {

            throw new AppError(
                "Invalid discovery parameters",
                400
            );

        }

        const result =
            await listPublicExpertProfiles(
                validation.data
            );

        return res.json({

            status: "success",

            data: result

        });

    } catch (error) {

        next(error);

    }

});


router.get(
    "/:expertId/availability",
    async (req, res, next) => {

        try {

            const expertId =
                validateExpertId(req.params.expertId);

            rejectQueryParameters(req.query);

            const availability =
                await getPublicExpertAvailability(
                    expertId
                );

            if (!availability) {

                throw new AppError(
                    "Expert not found",
                    404
                );

            }

            return res.json({

                status: "success",

                data: availability

            });

        } catch (error) {

            next(error);

        }

    }
);


router.get("/:expertId", async (req, res, next) => {

    try {

        const expertId =
            validateExpertId(req.params.expertId);

        rejectQueryParameters(req.query);

        const expert =
            await findPublicExpertProfile(expertId);

        if (!expert) {

            throw new AppError(
                "Expert not found",
                404
            );

        }

        return res.json({

            status: "success",

            data: expert

        });

    } catch (error) {

        next(error);

    }

});


export default router;