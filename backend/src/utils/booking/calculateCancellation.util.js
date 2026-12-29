import AppError from "../AppError.js";


function getISTCalendarDate(value) {

    const date = new Date(value);

    if (!Number.isFinite(date.getTime())) {

        throw new AppError(
            "Invalid workshop date",
            400
        );

    }

    const parts = new Intl.DateTimeFormat(
        "en-GB",
        {

            timeZone: "Asia/Kolkata",

            year: "numeric",

            month: "2-digit",

            day: "2-digit"

        }
    ).formatToParts(date);

    const get = type =>
        Number(
            parts.find(part => part.type === type).value
        );

    return Date.UTC(

        get("year"),

        get("month") - 1,

        get("day")

    );

}


export function calculateCancellation({

    startsAt,

    cancelledAt,

    expertArrivedAt = null,

    cancelledByRole,

    advancePaidPaise,

    policyVersion

}) {

    if (
        !["client", "expert"].includes(
            cancelledByRole
        )
    ) {

        throw new AppError(
            "Invalid cancellation actor",
            400
        );

    }

    if (
        !Number.isSafeInteger(advancePaidPaise) ||
        advancePaidPaise < 0
    ) {

        throw new AppError(
            "Invalid advance amount",
            409
        );

    }

    if (
        !["2026-12-v1", "2026-12-v2"]
            .includes(policyVersion)
    ) {

        throw new AppError(
            "Unsupported cancellation policy",
            409
        );

    }

    const start = new Date(startsAt);

    const cancelled = new Date(cancelledAt);

    if (
        !Number.isFinite(start.getTime()) ||
        !Number.isFinite(cancelled.getTime())
    ) {

        throw new AppError(
            "Invalid cancellation dates",
            400
        );

    }

    const hoursBefore = (

        start.getTime() -
        cancelled.getTime()

    ) / 3600000;

    const daysBefore = Math.max(

        0,

        (
            getISTCalendarDate(start) -
            getISTCalendarDate(cancelled)
        ) / 86400000

    );

    let refundPercent;

    if (cancelledByRole === "expert") {

        refundPercent = 100;

    } else if (
        expertArrivedAt ||
        hoursBefore < 2
    ) {

        refundPercent = 0;

    } else if (
        policyVersion === "2026-12-v1"
    ) {

        if (hoursBefore >= 96) {

            refundPercent = 100;

        } else if (hoursBefore >= 48) {

            refundPercent = 80;

        } else if (hoursBefore >= 24) {

            refundPercent = 60;

        } else {

            refundPercent = 40;

        }

    } else {

        if (daysBefore >= 4) {

            refundPercent = 100;

        } else if (daysBefore >= 2) {

            refundPercent = 80;

        } else if (daysBefore >= 1) {

            refundPercent = 60;

        } else {

            refundPercent = 40;

        }

    }

    const refundAmountPaise = Math.round(

        advancePaidPaise *
        refundPercent / 100

    );

    const retainedAmountPaise =

        advancePaidPaise -
        refundAmountPaise;

    const expertSharePaise = Math.round(

        retainedAmountPaise * 80 / 100

    );

    const unwindSharePaise =

        retainedAmountPaise -
        expertSharePaise;

    return {

        policyVersion,

        daysBeforeSession: daysBefore,

        refundPercent,

        advancePaidPaise,

        refundAmountPaise,

        retainedAmountPaise,

        expertSharePaise,

        unwindSharePaise

    };

}