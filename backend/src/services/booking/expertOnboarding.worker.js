import pool from "../../config/database.js";

import {
    processScheduledExpertOnboarding
} from "./onboarding.service.js";


const WORKER_CONFIG = Object.freeze({

    POLL_INTERVAL_MS: 15000,

    BATCH_SIZE: 10,

    MAX_ATTEMPTS: 5,

    RETRY_DELAY_SECONDS: 60,

    EMAIL_RECOVERY_TIMEOUT_MINUTES: 10

});


let timer = null;
let activeRun = null;
let running = false;


// ============================================
// EXPIRE UNUSED CONFIRMATION LINKS
// ============================================

const expireConfirmationLinks = async () => {

    await pool.query(`
        UPDATE public.booking_expert_onboarding_workflows

        SET
            status = 'expired',
            failure_code = 'CONFIRMATION_EXPIRED',
            updated_at = clock_timestamp()

        WHERE status = 'awaiting_confirmation'
          AND confirmation_expires_at <= clock_timestamp()
    `);
};


// ============================================
// RECOVER INTERRUPTED EMAIL DELIVERY
// ============================================

const recoverInterruptedEmailDelivery = async () => {

    await pool.query(`
        UPDATE public.booking_expert_onboarding_workflows

        SET
            invitation_email_status = 'unknown',
            failure_code = 'INVITATION_EMAIL_DELIVERY_UNCERTAIN',
            updated_at = clock_timestamp()

        WHERE status = 'invitation_issued'
          AND invitation_email_status = 'pending'
          AND updated_at <= clock_timestamp()
              - make_interval(mins => $1::integer)
    `, [
        WORKER_CONFIG.EMAIL_RECOVERY_TIMEOUT_MINUTES
    ]);

    await pool.query(`
        UPDATE public.booking_expert_onboarding_workflows

        SET
            confirmation_email_status = 'unknown',
            failure_code = 'CONFIRMATION_EMAIL_DELIVERY_UNCERTAIN',
            updated_at = clock_timestamp()

        WHERE status = 'awaiting_confirmation'
          AND confirmation_email_status = 'pending'
          AND updated_at <= clock_timestamp()
              - make_interval(mins => $1::integer)
    `, [
        WORKER_CONFIG.EMAIL_RECOVERY_TIMEOUT_MINUTES
    ]);
};


// ============================================
// FIND DUE WORKFLOWS
// ============================================

const findDueWorkflows = async () => {

    const { rows } = await pool.query(`
        SELECT workflow_id

        FROM public.booking_expert_onboarding_workflows

        WHERE status = 'scheduled'
          AND confirmed_at IS NOT NULL
          AND scheduled_at <= clock_timestamp()
          AND (
              next_attempt_at IS NULL
              OR next_attempt_at <= clock_timestamp()
          )

        ORDER BY scheduled_at ASC

        LIMIT $1::integer
    `, [
        WORKER_CONFIG.BATCH_SIZE
    ]);

    return rows;
};


// ============================================
// RETRY TRANSACTIONAL PROCESSING FAILURES
// ============================================

const recordProcessingFailure = async (
    workflowId
) => {

    await pool.query(`
        UPDATE public.booking_expert_onboarding_workflows

        SET
            attempt_count = attempt_count + 1,

            status = CASE
                WHEN attempt_count + 1 >= $2::integer
                    THEN 'failed'
                ELSE 'scheduled'
            END,

            next_attempt_at = CASE
                WHEN attempt_count + 1 >= $2::integer
                    THEN NULL
                ELSE clock_timestamp()
                    + make_interval(secs => $3::integer)
            END,

            failure_code = 'ONBOARDING_PROCESSING_FAILED',

            updated_at = clock_timestamp()

        WHERE workflow_id = $1::uuid
          AND status = 'scheduled'
          AND (
              next_attempt_at IS NULL
              OR next_attempt_at <= clock_timestamp()
          )
    `, [
        workflowId,
        WORKER_CONFIG.MAX_ATTEMPTS,
        WORKER_CONFIG.RETRY_DELAY_SECONDS
    ]);
};


// ============================================
// EXECUTE ONE WORKER CYCLE
// ============================================

const runWorkerCycle = async () => {

    await expireConfirmationLinks();

    await recoverInterruptedEmailDelivery();

    const workflows = await findDueWorkflows();

    for (const workflow of workflows) {

        if (!running) {
            break;
        }

        try {

            await processScheduledExpertOnboarding(
                workflow.workflow_id
            );

        } catch (error) {

            console.error(
                "[BOOKING] Scheduled onboarding failed",
                {
                    workflowId: workflow.workflow_id,
                    code: error?.code || "PROCESSING_ERROR"
                }
            );

            await recordProcessingFailure(
                workflow.workflow_id
            ).catch(() => {

                console.error(
                    "[BOOKING] Unable to persist onboarding retry",
                    {
                        workflowId: workflow.workflow_id
                    }
                );

            });
        }
    }
};


// ============================================
// NON-OVERLAPPING WORKER EXECUTION
// ============================================

const tick = () => {

    if (!running || activeRun) {
        return;
    }

    activeRun = runWorkerCycle()

        .catch(() => {

            console.error(
                "[BOOKING] Onboarding worker cycle failed"
            );

        })

        .finally(() => {

            activeRun = null;

        });
};


// ============================================
// START WORKER
// ============================================

export const startExpertOnboardingWorker = () => {

    if (
        running ||
        process.env.NODE_ENV === "test" ||
        process.env.BOOKING_ONBOARDING_WORKER_ENABLED === "false"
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
        "[BOOKING] Expert onboarding worker started"
    );
};


// ============================================
// GRACEFUL WORKER SHUTDOWN
// ============================================

export const stopExpertOnboardingWorker = async () => {

    running = false;

    if (timer) {

        clearInterval(timer);

        timer = null;
    }

    if (activeRun) {
        await activeRun;
    }

};