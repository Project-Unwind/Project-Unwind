import { randomUUID } from "node:crypto";

import pool from "../../config/database.js";
import {
    retrievePaymentProof
} from "./paymentProof.service.js";
import AppError from "../../utils/AppError.js";
import {
    createReceiptSnapshot
} from "../../models/booking/bookingReceipt.model.js";

import {
    BOOKING_POLICY_VERSION
} from "../../config/booking/bookingPolicy.config.js";
import {
    BOOKING_PAYMENT_CONFIG
} from "../../config/booking/payment.config.js";
import {
    findAcceptedPolicyVersion
} from "../../models/booking/bookingPolicyAcceptance.model.js";
import * as model
    from "../../models/booking/adminBookingPayment.model.js";


export async function assertPaymentAdmin(
    db,
    adminId,
    adminSessionId
) {

    const account = await db.query(`

        SELECT user_id

        FROM public.users

        WHERE user_id = $1::UUID

          AND role = 'admin'

          AND account_status = 'active'

          AND email_verified = TRUE

        FOR SHARE

    `, [adminId]);

    if (account.rowCount !== 1) {

        throw new AppError(
            "Administrator is not eligible",
            403
        );

    }

    const session = await db.query(`

        SELECT admin_access_session_id

        FROM public.admin_access_sessions

        WHERE admin_access_session_id = $1::UUID

          AND admin_id = $2::UUID

          AND revoked_at IS NULL

          AND expires_at > clock_timestamp()

        FOR SHARE

    `, [adminSessionId, adminId]);

    if (session.rowCount !== 1) {

        throw new AppError(
            "Administrator session is no longer valid",
            401
        );

    }

}


export async function withAdminTransaction(
    adminId,
    adminSessionId,
    operation
) {

    const db = await pool.connect();

    try {

        await db.query("BEGIN");

        await assertPaymentAdmin(
            db,
            adminId,
            adminSessionId
        );

        const result = await operation(db);

        await db.query("COMMIT");

        return result;

    } catch (error) {

        await db.query("ROLLBACK")
            .catch(() => {});

        if (error.code === "23505") {

            throw new AppError(
                "Conflicting payment or receipt reference",
                409
            );

        }

        throw error;

    } finally {

        db.release();

    }

}


export async function writePaymentAudit(
    db,
    {
        adminId,
        adminSessionId,
        paymentId,
        action,
        reason = null,
        oldValue = null,
        newValue = null,
        metadata = {}
    }
) {

    await db.query(`

        INSERT INTO public.admin_audit_logs (

            admin_id,
            action,
            target_type,
            target_id,
            reason,
            old_value,
            new_value,
            metadata

        )

        VALUES (

            $1::UUID,
            $2,
            'booking_payment',
            $3::UUID,
            $4,
            $5::JSONB,
            $6::JSONB,
            $7::JSONB

        )

    `, [

        adminId,

        action,

        paymentId,

        reason,

        oldValue === null
            ? null
            : JSON.stringify(oldValue),

        newValue === null
            ? null
            : JSON.stringify(newValue),

        JSON.stringify({
            ...metadata,
            adminSessionId
        })

    ]);

}


function generateReceiptReference() {

    const year = new Intl.DateTimeFormat(
        "en-IN",
        {
            year: "numeric",
            timeZone: "Asia/Kolkata"
        }
    ).format(new Date());

    const suffix = randomUUID()
        .replaceAll("-", "")
        .slice(0, 16)
        .toUpperCase();

    return (
        `${BOOKING_PAYMENT_CONFIG.receipt.prefix}` +
        `-${year}-${suffix}`
    );

}


export async function listPendingPayments({

    adminId,

    adminSessionId,

    page = 1,

    limit = 20

}) {

    return withAdminTransaction(

        adminId,

        adminSessionId,

        async db => {

            const payments =
                await model.listSubmittedPayments(
                    db,
                    {
                        limit,
                        offset: (page - 1) * limit
                    }
                );

            return {
                page,
                limit,
                payments
            };

        }

    );

}


export async function approvePayment({

    adminId,

    adminSessionId,

    paymentId,

    input

}) {

    return withAdminTransaction(

        adminId,

        adminSessionId,

        async db => {

            const record =
                await model.lockPaymentForReview(
                    db,
                    paymentId
                );

            if (!record) {

                throw new AppError(
                    "Payment not found",
                    404
                );

            }

            const { booking, payment } = record;

            if (
                payment.status === "verified" &&
                payment.receipt_reference
            ) {

                return {

                    paymentId,

                    paymentStatus: "verified",

                    bookingStatus: booking.status,

                    receiptReference:
                        payment.receipt_reference,

                    replayed: true

                };

            }

            if (
                payment.status !== "submitted" ||
                booking.status !== "awaiting_payment" ||
                !booking.payment_review_started_at
            ) {

                throw new AppError(
                    "Payment is not awaiting verification",
                    409
                );

            }

            if (input.bankTransactionVerified !== true) {

                throw new AppError(
                    "Actual bank transaction must be verified",
                    400
                );

            }

            const expectedAmount = Math.round(

                Number(booking.final_price_paise) *

                BOOKING_PAYMENT_CONFIG.advancePercent /

                100

            );

            if (
                ![3000, 15000].includes(expectedAmount) ||

                Number(booking.advance_percent) !==
                    BOOKING_PAYMENT_CONFIG.advancePercent ||

                Number(payment.amount_paise) !==
                    expectedAmount ||

                input.verifiedAmountPaise !==
                    expectedAmount
            ) {

                throw new AppError(
                    "Verified payment amount does not match",
                    409
                );

            }

            if (
                input.paymentReference !==
                    payment.payment_reference
            ) {

                throw new AppError(
                    "Bank transaction reference does not match",
                    409
                );

            }

            const duplicate =
                await model.findVerifiedReference(

                    db,

                    payment.payment_reference,

                    paymentId

                );

            if (duplicate) {

                throw new AppError(
                    "Transaction reference has already been verified",
                    409
                );

            }

            const timing = await db.query(`

                SELECT

                    starts_at > clock_timestamp()
                        AS workshop_pending,

                    (
                        $2::TIMESTAMPTZ >= expert_accepted_at

                        AND $2::TIMESTAMPTZ
                            <= payment_review_started_at

                        AND $2::TIMESTAMPTZ
                            <= clock_timestamp()

                    ) AS payment_time_valid

                FROM public.booking_requests

                WHERE booking_id = $1::UUID

            `, [
                booking.booking_id,
                input.paidAt
            ]);

            if (!timing.rows[0]?.workshop_pending) {

                throw new AppError(
                    "Workshop start time has passed. Manual reconciliation required.",
                    409
                );

            }

            if (!timing.rows[0]?.payment_time_valid) {

                throw new AppError(
                    "Invalid bank transaction timestamp",
                    409
                );

            }

            const receiptReference =
                generateReceiptReference();

            const verified =
                await model.verifyAdvancePayment(

                    db,

                    {
                        paymentId,
                        adminId,
                        paidAt: input.paidAt,
                        receiptReference
                    }

                );

            if (!verified) {

                throw new AppError(
                    "Payment verification failed",
                    409
                );

            }

            const confirmed =
                await model.confirmPaidBooking(

                    db,

                    booking.booking_id

                );

            if (!confirmed) {

                throw new AppError(
                    "Booking confirmation failed",
                    409
                );

            }

      const acceptedPolicyVersion =
    await findAcceptedPolicyVersion(

        db,

        booking.booking_id,

        booking.client_user_id

    );

if (!acceptedPolicyVersion) {

    throw new AppError(
        "Booking policy acceptance could not be verified",
        409
    );

}

const receiptSnapshot =
    await createReceiptSnapshot(

        db,

        paymentId,

        acceptedPolicyVersion

    );

if (!receiptSnapshot) {

    throw new AppError(
        "Receipt creation failed",
        500
    );

}

            await model.insertPaymentStatusEvent(

                db,

                {
                    bookingId: booking.booking_id,

                    adminId,

                    previousStatus: "awaiting_payment",

                    nextStatus: "confirmed",

                    reason:
                        "Advance payment verified by Unwind"
                }

            );

            await writePaymentAudit(

                db,

                {
                    adminId,

                    adminSessionId,

                    paymentId,

                    action: "booking_advance_verified",

                    oldValue: {
                        paymentStatus: "submitted",
                        bookingStatus: "awaiting_payment"
                    },

                    newValue: {
                        paymentStatus: "verified",
                        bookingStatus: "confirmed"
                    },

                    metadata: {
                        bookingReference:
                            booking.booking_reference,

                        amountPaise: expectedAmount,

                        receiptReference,

                        bankTransactionVerified: true
                    }
                }

            );

            return {

                paymentId,

                bookingReference:
                    confirmed.booking_reference,

                paymentStatus: "verified",

                bookingStatus: "confirmed",

                amountPaise: expectedAmount,

                receiptReference,

                confirmedAt: confirmed.confirmed_at,

                replayed: false

            };

        }

    );

}


export async function rejectPayment({

    adminId,

    adminSessionId,

    paymentId,

    input

}) {

    return withAdminTransaction(

        adminId,

        adminSessionId,

        async db => {

            const record =
                await model.lockPaymentForReview(
                    db,
                    paymentId
                );

            if (!record) {

                throw new AppError(
                    "Payment not found",
                    404
                );

            }

            const { booking, payment } = record;

            if (
                payment.status !== "submitted" ||
                booking.status !== "awaiting_payment" ||
                !booking.payment_review_started_at
            ) {

                throw new AppError(
                    "Payment is not awaiting review",
                    409
                );

            }

            if (
                input.bankTransactionNotReceived !== true
            ) {

                throw new AppError(
                    "Received or uncertain funds require reconciliation",
                    409
                );

            }

            const rejected =
                await model.rejectAdvancePayment(

                    db,

                    {
                        paymentId,
                        adminId,
                        reason: input.reason
                    }

                );

            if (!rejected) {

                throw new AppError(
                    "Payment rejection failed",
                    409
                );

            }

            const released =
                await model.releasePaymentReview(

                    db,

                    booking.booking_id

                );

            if (!released) {

                throw new AppError(
                    "Unable to release payment review",
                    409
                );

            }

            if (released.status !== booking.status) {

                await model.insertPaymentStatusEvent(

                    db,

                    {
                        bookingId: booking.booking_id,

                        adminId,

                        previousStatus: booking.status,

                        nextStatus: released.status,

                        reason:
                            "Advance rejected after payment deadline"
                    }

                );

            }

            await writePaymentAudit(

                db,

                {
                    adminId,

                    adminSessionId,

                    paymentId,

                    action: "booking_advance_rejected",

                    reason: input.reason,

                    oldValue: {
                        paymentStatus: "submitted",
                        bookingStatus: booking.status
                    },

                    newValue: {
                        paymentStatus: "rejected",
                        bookingStatus: released.status
                    },

                    metadata: {
                        bookingReference:
                            booking.booking_reference,

                        bankTransactionNotReceived: true
                    }
                }

            );

            return {

                paymentId,

                paymentStatus: "rejected",

                bookingStatus: released.status,

                rejectionReason:
                    rejected.rejection_reason

            };

        }

    );

}

export async function getAdminPaymentProof({

    adminId,

    adminSessionId,

    paymentId

}) {

    const payment = await withAdminTransaction(

        adminId,

        adminSessionId,

        async db => {

            const record =
                await model.findPaymentProof(
                    db,
                    paymentId
                );

            if (!record) {

                throw new AppError(
                    "Payment proof not found",
                    404
                );

            }

            return record;

        }

    );


    // External retrieval outside database transaction.

    const proof =
        await retrievePaymentProof(payment);


    // Revalidate administrator after retrieval.

    await withAdminTransaction(

        adminId,

        adminSessionId,

        async db => {

            const current =
                await model.findPaymentProof(
                    db,
                    paymentId
                );

            if (
                !current ||

                current.proof_sha256 !==
                    payment.proof_sha256 ||

                current.proof_public_id !==
                    payment.proof_public_id ||

                current.proof_asset_id !==
                    payment.proof_asset_id ||

                current.proof_format !==
                    payment.proof_format ||

                Number(current.proof_size_bytes) !==
                    Number(payment.proof_size_bytes)
            ) {

                throw new AppError(
                    "Payment proof is no longer available",
                    409
                );

            }

            await writePaymentAudit(

                db,

                {
                    adminId,

                    adminSessionId,

                    paymentId,

                    action:
                        "booking_payment_proof_accessed",

                    metadata: {
                        bookingId:
                            current.booking_id,

                        paymentStatus:
                            current.status
                    }
                }

            );

        }

    );

    return proof;

}