import express from "express";
import rateLimit from "express-rate-limit";

import { z } from "zod";

import AppError from "../../utils/AppError.js";

import {
    listPublicExpertProfiles,
    findPublicExpertProfile
} from "../../models/booking/publicExpertProfile.model.js";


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


const paginationSchema = z.object({

    page: z.coerce.number()
        .int()
        .min(1)
        .max(10000)
        .default(1),

    limit: z.coerce.number()
        .int()
        .min(1)
        .max(50)
        .default(20)

}).strict();


const expertIdSchema = z.string().uuid();


router.use(publicLimiter);


router.use((req, res, next) => {

    res.setHeader("Cache-Control", "no-store");

    res.setHeader(
        "X-Content-Type-Options",
        "nosniff"
    );

    next();

});


router.get("/", async (req, res, next) => {

    try {

        const validation =
            paginationSchema.safeParse(req.query);

        if (!validation.success) {

            throw new AppError(
                "Invalid pagination parameters",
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


router.get("/:expertId", async (req, res, next) => {

    try {

        const validation =
            expertIdSchema.safeParse(
                req.params.expertId
            );

        if (!validation.success) {

            throw new AppError(
                "Invalid expert identifier",
                400
            );

        }

        if (Object.keys(req.query).length) {

            throw new AppError(
                "Unexpected query parameters",
                400
            );

        }

        const expert =
            await findPublicExpertProfile(
                validation.data
            );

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