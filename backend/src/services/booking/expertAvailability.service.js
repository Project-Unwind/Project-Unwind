import AppError from "../../utils/AppError.js";

import * as model
    from "../../models/booking/expertAvailability.model.js";

import {
    withExpertTransaction
} from "./expertBooking.service.js";
import {
    expireExpertRequests
} from "../../models/booking/expertBooking.model.js";
import {
    WORKSHOP_CONFIG
} from "../../config/booking/workshop.config.js";


export async function getAvailability(expert) {

    return withExpertTransaction(
        expert,
        async db => ({

            timezone: WORKSHOP_CONFIG.timezone,

            workingDays:
                WORKSHOP_CONFIG.workingDays,

            workingHours:
                WORKSHOP_CONFIG.workingHours,

            durations:
                WORKSHOP_CONFIG.durations,

            unavailability:
                await model.listUnavailability(
                    db,
                    expert.expertId
                )

        })
    );

}


export async function createUnavailability(
    expert,
    input
) {

    return withExpertTransaction(
        expert,
        async db => {
await expireExpertRequests(
    db,
    expert.expertId
);
            const inspection =
                await model.inspectUnavailabilityRange(
                    db,
                    expert.expertId,
                    input.startDate,
                    input.endDate
                );

            if (!inspection.valid_range) {

                throw new AppError(
                    "Select a valid date range within the next 365 days",
                    400
                );

            }

            if (inspection.booking_conflict) {

                throw new AppError(
                    "This date range conflicts with an existing workshop",
                    409
                );

            }

            if (inspection.overlapping_block) {

                throw new AppError(
                    "This date range overlaps an existing availability block",
                    409
                );

            }

            const block =
                await model.insertUnavailability(
                    db,
                    expert.expertId,
                    input
                );

            return {

                unavailabilityId:
                    block.unavailability_id,

                startDate: input.startDate,

                endDate: input.endDate,

                reasonCode:
                    input.reasonCode ?? null

            };

        }
    );

}


export async function removeUnavailability(
    expert,
    unavailabilityId
) {

    return withExpertTransaction(
        expert,
        async db => {

            const removed =
                await model.deleteUnavailability(
                    db,
                    expert.expertId,
                    unavailabilityId
                );

            if (!removed) {

                throw new AppError(
                    "Availability block not found",
                    404
                );

            }

            return {

                unavailabilityId,

                removed: true

            };

        }
    );

}