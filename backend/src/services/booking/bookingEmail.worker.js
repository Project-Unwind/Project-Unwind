import * as outbox
    from "../../models/booking/bookingEmailOutbox.model.js";
import {
    expireDueBookingRequests
} from "../../models/booking/bookingExpiration.model.js";
import {
    sendNewBookingRequestEmail,
    sendClientAcceptanceEmail
} from "./bookingRequestEmail.service.js";


const WORKER_CONFIG = Object.freeze({

    POLL_INTERVAL_MS: 15000,

    BATCH_SIZE: 10

});


let timer = null;
let activeRun = null;
let running = false;


async function processEmail(job) {
const handlers = {

    expert_new_request: {

        getRecipient:
            outbox.getBookingEmailRecipient,

        sendEmail:
            sendNewBookingRequestEmail

    },

    client_expert_accepted: {

        getRecipient:
            outbox.getClientAcceptanceEmailRecipient,

        sendEmail:
            sendClientAcceptanceEmail

    }

};

const handler = handlers[job.event_type];

if (!handler) {

    await outbox.finishBookingEmail(

        job,

        "failed",

        "UNSUPPORTED_BOOKING_EMAIL_EVENT"

    );

    return;

}
    let recipient;

    try {

    recipient =
    await handler.getRecipient(
        job.booking_id
    );

    } catch {

        await outbox.retryBookingEmail(
            job,
            "RECIPIENT_LOOKUP_FAILED"
        );

        return;

    }

    if (!recipient) {

        await outbox.finishBookingEmail(
            job,
            "cancelled",
            "BOOKING_OR_RECIPIENT_UNAVAILABLE"
        );

        return;

    }

    let delivery;

    try {

     delivery =
    await handler.sendEmail(
        recipient
    );

    } catch (error) {

        if (
            error.code === "EMAIL_PROVIDER_REJECTED" ||
            error.code === "EMAIL_LOG_CREATION_FAILED"
        ) {

            await outbox.retryBookingEmail(
                job,
                error.code
            );

        } else {

            await outbox.finishBookingEmail(
                job,
                "unknown",
                "EMAIL_DELIVERY_UNCERTAIN"
            );

        }

        return;

    }

    if (
        !delivery?.success ||
        !delivery.messageId
    ) {

        await outbox.finishBookingEmail(
            job,
            "unknown",
            "EMAIL_RESPONSE_UNCERTAIN"
        );

        return;

    }

    const persisted =
        await outbox.markBookingEmailSent(
            job,
            delivery.messageId
        );

    if (!persisted) {

        console.error(
            "[BOOKING_EMAIL] Unable to finalize claim",
            {
                outboxId: job.outbox_id
            }
        );

    }

}


async function runWorkerCycle() {

    try {

    await expireDueBookingRequests();

} catch {

    console.error(
        "[BOOKING_EXPIRATION] Expiration cycle failed"
    );

}

await outbox.recoverInterruptedBookingEmails();

    for (
        let index = 0;
        index < WORKER_CONFIG.BATCH_SIZE;
        index++
    ) {

        if (!running) break;

        const job =
            await outbox.claimNextBookingEmail();

        if (!job) break;

        try {

            await processEmail(job);

        } catch {

            console.error(
                "[BOOKING_EMAIL] Processing failed",
                {
                    outboxId: job.outbox_id
                }
            );

        }

    }

}


function tick() {

    if (!running || activeRun) return;

    activeRun = runWorkerCycle()

        .catch(() => {

            console.error(
                "[BOOKING_EMAIL] Worker cycle failed"
            );

        })

        .finally(() => {

            activeRun = null;

        });

}


export function startBookingEmailWorker() {

    if (
        running ||
        process.env.NODE_ENV === "test" ||
        process.env.BOOKING_EMAIL_WORKER_ENABLED !== "true"
    ) {

        return;

    }

    running = true;

    timer = setInterval(
        tick,
        WORKER_CONFIG.POLL_INTERVAL_MS
    );

    timer.unref?.();

    tick();

    console.log(
        "[BOOKING_EMAIL] Worker started"
    );

}


export async function stopBookingEmailWorker() {

    running = false;

    if (timer) {

        clearInterval(timer);

        timer = null;

    }

    if (activeRun) {

        await activeRun;

    }

}