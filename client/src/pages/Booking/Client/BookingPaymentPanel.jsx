import {
    useEffect,
    useRef,
    useState
} from "react";

import {
    useBookingPayment,
    useBookingMutation
} from "../../../hooks/booking/useClientBooking";
import {
    getBookingPaymentQr,
    downloadBookingReceipt
} from "../../../services/booking/clientBooking.service";

import {
    formatPrice,
    formatBookingDate
} from "./ClientBookingShared";


const MAX_FILE_SIZE = 5 * 1024 * 1024;

const ALLOWED_TYPES = [
    "image/jpeg",
    "image/png"
];


export default function BookingPaymentPanel({

    reference,
    onUpdated

}) {

    const resource = useBookingPayment(reference);

    const mutation = useBookingMutation();

    const payment = resource.data;

    const [qrUrl, setQrUrl] = useState("");

    const [qrError, setQrError] = useState("");

    const [qrLoading, setQrLoading] = useState(false);

    const [qrAttempt, setQrAttempt] = useState(0);

    const [transactionReference, setTransactionReference] =
        useState("");

    const [proof, setProof] = useState(null);

    const [proofUrl, setProofUrl] = useState("");

    const [formError, setFormError] = useState("");

    const [confirmedAmount, setConfirmedAmount] =
        useState(false);
const [submitted, setSubmitted] = useState(false);

const previousPaymentId = useRef(null);
    const [receiptDownloading, setReceiptDownloading] =
    useState(false);

const [receiptError, setReceiptError] =
    useState("");

const receiptLock = useRef(false);

    const [now, setNow] = useState(() => Date.now());

    const submissionKey = useRef(null);

    const fileInput = useRef(null);


    useEffect(() => {

        const timer = setInterval(
            () => setNow(Date.now()),
            1000
        );

        return () => clearInterval(timer);

    }, []);


    const deadline = new Date(
        payment?.payment_deadline_at || 0
    ).getTime();

    const remaining = Math.max(
        0,
        deadline - now
    );

    const underReview =

        submitted ||

        payment?.payment_status === "submitted" ||

        payment?.payment_status === "pending" ||

        Boolean(payment?.payment_review_started_at);


    const canPay = Boolean(

        payment &&

        payment.booking_status === "awaiting_payment" &&

        !underReview &&

        payment.payment_status !== "verified" &&

        remaining > 0

    );
useEffect(() => {

    if (
        submitted &&
        payment?.payment_status === "rejected" &&
        payment?.payment_id &&
        payment.payment_id !== previousPaymentId.current &&
        !payment?.payment_review_started_at
    ) {

        setSubmitted(false);

    }

}, [
    submitted,
    payment?.payment_id,
    payment?.payment_status,
    payment?.payment_review_started_at
]);

    useEffect(() => {

        if (!canPay) {

            setQrUrl("");
            setQrLoading(false);

            return;

        }

        const controller = new AbortController();

        let active = true;

        let objectUrl = "";

        setQrLoading(true);
        setQrError("");
        setQrUrl("");

        getBookingPaymentQr(
            reference,
            controller.signal
        )

            .then(blob => {

                if (!active) return;

                if (blob.type !== "image/png") {

                    throw new Error(
                        "Invalid payment QR response"
                    );

                }

                objectUrl =
                    URL.createObjectURL(blob);

                setQrUrl(objectUrl);

            })

            .catch(() => {

                if (!active) return;

                setQrError(
                    "Payment QR is unavailable. Refresh before making any payment."
                );

            })

            .finally(() => {

                if (active) {
                    setQrLoading(false);
                }

            });

        return () => {

            active = false;

            controller.abort();

            if (objectUrl) {

                URL.revokeObjectURL(objectUrl);

            }

        };

    }, [reference, canPay, qrAttempt]);


    useEffect(() => {

        if (!proof) {

            setProofUrl("");

            return;

        }

        const url =
            URL.createObjectURL(proof);

        setProofUrl(url);

        return () => URL.revokeObjectURL(url);

    }, [proof]);


    function resetSubmissionKey() {

        submissionKey.current = null;

        mutation.clearError();

        setFormError("");

    }


    function handleReferenceChange(event) {

        const value = event.target.value

            .replace(/\D/g, "")

            .slice(0, 12);

        setTransactionReference(value);

        resetSubmissionKey();

    }


    function handleFileChange(event) {

        const file = event.target.files?.[0];

        setProof(null);

        resetSubmissionKey();

        if (!file) return;

        if (!ALLOWED_TYPES.includes(file.type)) {

            setFormError(
                "Only JPG and PNG screenshots are allowed."
            );

            event.target.value = "";

            return;

        }

        if (
            file.size <= 0 ||
            file.size > MAX_FILE_SIZE
        ) {

            setFormError(
                "Screenshot must be smaller than or equal to 5 MB."
            );

            event.target.value = "";

            return;

        }

        setProof(file);

    }
async function handleDownloadReceipt() {

    if (
        receiptLock.current ||
        payment?.payment_status !== "verified" ||
        !payment.receipt_reference
    ) {
        return;
    }

    receiptLock.current = true;

    setReceiptDownloading(true);
    setReceiptError("");

    let objectUrl = "";
    let link;

    try {

        const blob =
            await downloadBookingReceipt(reference);

        if (
            blob.type !== "application/pdf" ||
            blob.size === 0
        ) {

            throw new Error(
                "Invalid receipt response"
            );

        }

        const signature =
            await blob.slice(0, 5).text();

        if (signature !== "%PDF-") {

            throw new Error(
                "Invalid PDF receipt"
            );

        }

        objectUrl = URL.createObjectURL(blob);

        link = document.createElement("a");

        const safeReference = String(
            payment.receipt_reference
        ).replace(/[^a-zA-Z0-9-]/g, "");

        link.href = objectUrl;

        link.download =
            `${safeReference || "Unwind-Receipt"}.pdf`;

        document.body.appendChild(link);

        link.click();

    } catch {

        setReceiptError(
            "Unable to download your receipt. Please try again."
        );

    } finally {

        link?.remove();

        if (objectUrl) {

            const url = objectUrl;

            setTimeout(
                () => URL.revokeObjectURL(url),
                30000
            );

        }

        receiptLock.current = false;

        setReceiptDownloading(false);

    }

}

    async function handleSubmit(event) {

        event.preventDefault();

        if (mutation.pending || !canPay) return;

        setFormError("");

        if (!/^\d{12}$/.test(transactionReference)) {

            setFormError(
                "Enter a valid 12-digit UPI transaction reference."
            );

            return;

        }

        if (!proof) {

            setFormError(
                "Upload your payment screenshot."
            );

            return;

        }

        if (!confirmedAmount) {

            setFormError(
                "Confirm that you transferred the exact advance amount."
            );

            return;

        }

        if (!submissionKey.current) {

            submissionKey.current =
                crypto.randomUUID();

        }
previousPaymentId.current =
    payment?.payment_id ?? null;
        const result = await mutation.submitPayment(

            reference,

            {

                paymentReference:
                    transactionReference,

                paymentProof: proof,

                idempotencyKey:
                    submissionKey.current

            }

        );

        if (!result) {

            resource.retry();

            return;

        }

        setSubmitted(true);

        setProof(null);

        setTransactionReference("");

        setConfirmedAmount(false);

        submissionKey.current = null;

        if (fileInput.current) {

            fileInput.current.value = "";

        }

        resource.retry();

        onUpdated?.();

    }


    if (!payment) {

        return (

            <section className="cb-panel">

                <h2>Advance payment</h2>

                {resource.error ? (

                    <>

                        <p role="alert">
                            Unable to load payment information.
                        </p>

                        <button
                            type="button"
                            className="pb-button"
                            onClick={resource.retry}
                        >
                            Retry
                        </button>

                    </>

                ) : (

                    <p>Loading payment information...</p>

                )}

            </section>

        );

    }


    const price = Number(
        payment.final_price_paise
    );

    const advance = Math.round(

        price *
        Number(payment.advance_percent) /
        100

    );

    const balance = price - advance;

    const hours = Math.floor(
        remaining / 3600000
    );

    const minutes = Math.floor(
        remaining / 60000
    ) % 60;

    const seconds = Math.floor(
        remaining / 1000
    ) % 60;


    if (payment.payment_status === "verified") {

        return (

            <section className="cb-panel cb-payment-panel">

                <div className="cb-payment-success">

                    <strong>Advance payment verified</strong>

                    <p>
                        {formatPrice(
                            Number(payment.amount_paise)
                        )} received by Project Unwind.
                    </p>

                    <p>
                        Verified on: {
                            formatBookingDate(
                                payment.verified_at
                            )
                        }
                    </p>

                   {payment.receipt_reference && (

    <div className="cb-receipt-download">

        <p>
            Receipt: {payment.receipt_reference}
        </p>

        <button

            type="button"

            className="pb-button pb-button-primary"

            disabled={receiptDownloading}

            onClick={handleDownloadReceipt}

        >

            {receiptDownloading

                ? "Downloading receipt..."

                : "Download payment receipt (PDF)"}

        </button>

        <small>
            Official Project Unwind advance payment receipt.
        </small>

        {receiptError && (

            <p
                className="cb-payment-error"
                role="alert"
            >
                {receiptError}
            </p>

        )}

    </div>

)}

                </div>

            </section>

        );

    }


    if (underReview) {

        return (

            <section className="cb-panel cb-payment-panel">

                <div className="cb-payment-review">

                    <strong>
                        Payment verification pending
                    </strong>

                    <p>
                        Your payment is awaiting manual
                        verification by Project Unwind.
                    </p>

                    <p>
                        Do not make another payment.
                    </p>

                    {payment.payment_reference && (

                        <p>
                            Transaction reference: {
                                payment.payment_reference
                            }
                        </p>

                    )}

                    <button
                        type="button"
                        className="pb-button"
                        onClick={() => {

                            resource.retry();

                            onUpdated?.();

                        }}
                    >
                        Refresh payment status
                    </button>

                </div>

            </section>

        );

    }


    if (!canPay) {

        return (

            <section className="cb-panel">

                <h2>Payment unavailable</h2>

                <p>
                    This booking is no longer accepting
                    advance payment submissions.
                </p>

                <p>
                    If you have already transferred money,
                    contact Unwind support.
                    Do not pay again.
                </p>

                <button
                    type="button"
                    className="pb-button"
                    onClick={() => {

                        resource.retry();

                        onUpdated?.();

                    }}
                >
                    Refresh booking
                </button>

            </section>

        );

    }


    return (

        <section
            className="cb-panel cb-payment-panel"
            aria-labelledby="cb-payment-heading"
        >

            <h2 id="cb-payment-heading">
                Complete your advance payment
            </h2>

            <p>
                Transfer the exact advance amount using
                the official Project Unwind QR code.
            </p>

            <div className="cb-payment-countdown">

                <span>Payment window closes in</span>

                <strong>

                    {String(hours).padStart(2, "0")}:
                    {String(minutes).padStart(2, "0")}:
                    {String(seconds).padStart(2, "0")}

                </strong>

            </div>

            {payment.payment_status === "rejected" && (

                <div
                    className="cb-payment-warning"
                    role="alert"
                >

                    <strong>
                        Previous payment was rejected
                    </strong>

                    <p>
                        {payment.rejection_reason ||
                            "Payment could not be verified."}
                    </p>

                    <p>
                        Check your bank transaction before
                        attempting another payment.
                    </p>

                </div>

            )}

            <div className="cb-payment-amounts">

                <div>

                    <span>Total workshop fee</span>

                    <strong>{formatPrice(price)}</strong>

                </div>

                <div>

                    <span>Advance payable now</span>

                    <strong>{formatPrice(advance)}</strong>

                </div>

                <div>

                    <span>Payable directly to expert</span>

                    <strong>{formatPrice(balance)}</strong>

                </div>

            </div>

            <div className="cb-payment-qr">

                {qrLoading && (

                    <p>Loading secure payment QR...</p>

                )}

                {qrError && (

                    <>

                        <p role="alert">{qrError}</p>

                        <button
                            type="button"
                            className="pb-button"
                            onClick={() =>
                                setQrAttempt(value => value + 1)
                            }
                        >
                            Retry QR
                        </button>

                    </>

                )}

                {qrUrl && (

                    <>

                        <img
                            src={qrUrl}
                            alt="Official Project Unwind UPI payment QR code"
                        />

                        <strong>Pay to Project Unwind</strong>

                        <span>
                            Amount: {formatPrice(advance)}
                        </span>

                    </>

                )}

            </div>
<p className="cb-payment-warning">
    If money has already been debited from your account,
    do not pay again until the previous transaction
    has been reconciled with Unwind.
</p>
            <form
                className="cb-payment-form"
                onSubmit={handleSubmit}
            >

                <label htmlFor="cb-transaction-reference">

                    UPI transaction reference

                </label>

                <input
                    id="cb-transaction-reference"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={12}
                    placeholder="12-digit transaction reference"
                    value={transactionReference}
                    onChange={handleReferenceChange}
                    disabled={mutation.pending}
                    required
                />

                <label htmlFor="cb-payment-proof">

                    Payment screenshot

                </label>

                <input
                    id="cb-payment-proof"
                    ref={fileInput}
                    type="file"
                    accept="image/jpeg,image/png"
                    onChange={handleFileChange}
                    disabled={mutation.pending}
                    required
                />

                <small>
                    JPG or PNG. Maximum file size: 5 MB.
                    Avoid including unrelated bank information.
                </small>

                {proofUrl && (

                    <img
                        className="cb-payment-proof-preview"
                        src={proofUrl}
                        alt="Selected payment screenshot preview"
                    />

                )}

                <label className="cb-payment-checkbox">

                    <input
                        type="checkbox"
                        checked={confirmedAmount}
                        disabled={mutation.pending}
                        onChange={event =>
                            setConfirmedAmount(
                                event.target.checked
                            )
                        }
                    />

                    <span>
                        I confirm that I transferred exactly {
                            formatPrice(advance)
                        } to Project Unwind.
                    </span>

                </label>

                {(formError || mutation.error) && (

                    <p
                        className="cb-payment-error"
                        role="alert"
                    >

                        {formError || mutation.error}

                    </p>

                )}

                <button
                    type="submit"
                    className="pb-button pb-button-primary"
                    disabled={

                        mutation.pending ||

                        !canPay ||

                        !confirmedAmount ||

                        !proof ||

                        transactionReference.length !== 12

                    }
                >

                    {mutation.pending
                        ? "Submitting payment..."
                        : "Submit payment for verification"}

                </button>

                <small>

                    Your booking will only be confirmed
                    after Unwind verifies the actual
                    bank transaction.

                </small>

            </form>

        </section>

    );

}