import {
    useEffect,
    useRef,
    useState
} from "react";

import * as finance from
    "../../services/admin/adminBookingFinance.service";
import useBookingClock from "../../hooks/booking/useBookingClock";
import "./AdminBookingFinancePage.css";


const LIMIT = 20;

const TABS = {
    payments: "Advance payments",
    refunds: "Client refunds",
    settlements: "Expert settlements"
};

const LOADERS = {
    payments: finance.getPendingPayments,
    refunds: finance.getRefunds,
    settlements: finance.getSettlements
};

const FILTERS = {
    refunds: [
        "all",
        "pending",
        "processing",
        "completed",
        "failed"
    ],
    settlements: [
        "all",
        "pending",
        "approved",
        "processing",
        "paid",
        "failed",
        "cancelled"
    ]
};

const ACTION_LABELS = {
    approvePayment: "Approve advance payment",
    rejectPayment: "Reject advance payment",
    beginRefund: "Claim refund",
    verifyRefund: "Verify completed refund",
    approveSettlement: "Approve settlement",
    beginSettlement: "Begin settlement",
    verifySettlement: "Verify completed settlement"
};

const TRANSFER_ACTIONS = [
    "approvePayment",
    "verifyRefund",
    "verifySettlement"
];


function money(value) {

    if (value == null) return "—";

    return new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR"
    }).format(Number(value) / 100);

}


function date(value) {

    if (!value) return "—";

    return new Intl.DateTimeFormat("en-IN", {
        dateStyle: "medium",
        timeStyle: "medium",
        timeZone: "Asia/Kolkata"
    }).format(new Date(value));

}


function errorMessage(error) {

    return error.response?.data?.message ||
        "Unable to complete the request. Refresh and verify the current status.";

}


function getId(tab, row) {

    if (tab === "payments") return row.payment_id;

    if (tab === "refunds") return row.refund_id;

    return row.settlement_id;

}


export default function AdminBookingFinancePage() {

    const [tab, setTab] = useState("payments");
    const [filter, setFilter] = useState("all");
    const [page, setPage] = useState(1);
    const [revision, setRevision] = useState(0);

    const [rows, setRows] = useState([]);
    const [loading, setLoading] = useState(true);
    const [pending, setPending] = useState(false);

    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");

    const [selected, setSelected] = useState(null);
    const [action, setAction] = useState("");

    const [proofUrl, setProofUrl] = useState("");
    const [reference, setReference] = useState("");
    const [amount, setAmount] = useState("");
    const [transactionTime, setTransactionTime] = useState("");
    const [reason, setReason] = useState("");

    const [confirmed, setConfirmed] = useState(false);
    const [recipientVerified, setRecipientVerified] =
        useState(false);

    const lock = useRef(false);
    const proofController = useRef(null);
    const mounted = useRef(true);
const now = useBookingClock();

    useEffect(() => {

        mounted.current = true;

        return () => {

            mounted.current = false;
            proofController.current?.abort();

        };

    }, []);


    useEffect(() => {

        return () => {

            if (proofUrl) {
                URL.revokeObjectURL(proofUrl);
            }

        };

    }, [proofUrl]);


    useEffect(() => {

        const controller = new AbortController();

        setLoading(true);
        setRows([]);
        setError("");

        const params = {
            page,
            limit: LIMIT
        };

        if (tab !== "payments") {
            params.status = filter;
        }

        LOADERS[tab](params, controller.signal)

            .then(result => {

                if (controller.signal.aborted) return;

                if (!Array.isArray(result?.[tab])) {

                    throw new Error(
                        "Invalid finance response"
                    );

                }

                setRows(result[tab]);

            })

            .catch(error => {

                if (!controller.signal.aborted) {
                    setError(errorMessage(error));
                }

            })

            .finally(() => {

                if (!controller.signal.aborted) {
                    setLoading(false);
                }

            });

        return () => controller.abort();

    }, [tab, filter, page, revision]);


    function refresh() {

        setRevision(value => value + 1);

    }


    function resetForm() {

        proofController.current?.abort();

        setSelected(null);
        setAction("");
        setProofUrl("");
        setReference("");
        setAmount("");
        setTransactionTime("");
        setReason("");
        setConfirmed(false);
        setRecipientVerified(false);

    }


    function changeTab(nextTab) {

        if (lock.current) return;

        resetForm();

        setRows([]);
        setLoading(true);
        setTab(nextTab);
        setPage(1);
        setFilter("all");
        setNotice("");
        setError("");

    }


    function openAction(row, nextAction) {

        resetForm();

        setSelected(row);
        setAction(nextAction);
        setError("");
        setNotice("");

    }


    async function viewProof(row) {

        if (lock.current) return;

        openAction(row, "proof");

        lock.current = true;
        setPending(true);

        const controller = new AbortController();

        proofController.current = controller;

        try {

            const blob = await finance.getPaymentProof(
                row.payment_id,
                controller.signal
            );

            if (
                !(blob instanceof Blob) ||
                blob.size === 0 ||
                blob.size > 5 * 1024 * 1024 ||
                !["image/png", "image/jpeg"].includes(blob.type)
            ) {

                throw new Error("Invalid proof response");

            }

            if (
                mounted.current &&
                !controller.signal.aborted
            ) {

                setProofUrl(URL.createObjectURL(blob));

            }

        } catch (error) {

            if (
                mounted.current &&
                !controller.signal.aborted
            ) {
                setError(errorMessage(error));
            }

        } finally {

            lock.current = false;

            if (mounted.current) {
                setPending(false);
            }

        }

    }


    async function submitAction(event) {

        event.preventDefault();

        if (
            lock.current ||
            !selected ||
            !confirmed
        ) return;

        setError("");
        setNotice("");

        const transfer = TRANSFER_ACTIONS.includes(action);

        let amountPaise;
        let timestamp;

        if (transfer) {

            const enteredAmount = amount.trim();

            if (!/^\d+(\.\d{1,2})?$/.test(enteredAmount)) {

                setError("Enter a valid transaction amount.");
                return;

            }

            amountPaise = Math.round(
                Number(enteredAmount) * 100
            );

            if (
                !Number.isSafeInteger(amountPaise) ||
                amountPaise !== Number(selected.amount_paise)
            ) {

                setError(
                    "The bank transaction amount must match the obligation."
                );

                return;

            }

            const referencePattern =
                action === "approvePayment"
                    ? /^\d{12}$/
                    : /^[A-Za-z0-9-]{6,100}$/;

            if (!referencePattern.test(reference.trim())) {

                setError("Invalid transaction reference.");
                return;

            }

            if (
                action === "approvePayment" &&
                reference.trim() !== selected.payment_reference
            ) {

                setError(
                    "The bank reference does not match the submitted reference."
                );

                return;

            }

            const time = new Date(transactionTime);

           if (
    !transactionTime ||
    !Number.isFinite(time.getTime()) ||
    time.getTime() > now
) {

                setError(
                    "Enter the actual bank transaction date and time."
                );

                return;

            }

            timestamp = time.toISOString();

            if (
                action !== "approvePayment" &&
                !recipientVerified
            ) {

                setError("Recipient verification is required.");
                return;

            }

        }


        lock.current = true;
        setPending(true);

        try {

            let result;

            switch (action) {

                case "approvePayment":

                    result = await finance.approvePayment(
                        selected.payment_id,
                        {
                            bankTransactionVerified: true,
                            verifiedAmountPaise: amountPaise,
                            paymentReference: reference.trim(),
                            paidAt: timestamp
                        }
                    );

                    break;


                case "rejectPayment":

                    if (reason.trim().length < 10) {

                        throw new Error(
                            "A detailed rejection reason is required."
                        );

                    }

                    result = await finance.rejectPayment(
                        selected.payment_id,
                        {
                            bankTransactionNotReceived: true,
                            reason: reason.trim()
                        }
                    );

                    break;


                case "beginRefund":

                    result = await finance.beginRefund(
                        selected.refund_id
                    );

                    break;


                case "verifyRefund":

                    result = await finance.verifyRefund(
                        selected.refund_id,
                        {
                            bankTransferVerified: true,
                            recipientVerified: true,
                            refundedAmountPaise: amountPaise,
                            refundReference: reference.trim(),
                            processedAt: timestamp
                        }
                    );

                    break;


                case "approveSettlement":

                    result = await finance.approveSettlement(
                        selected.settlement_id
                    );

                    break;


                case "beginSettlement":

                    result = await finance.beginSettlement(
                        selected.settlement_id
                    );

                    break;


                case "verifySettlement":

                    result = await finance.verifySettlement(
                        selected.settlement_id,
                        {
                            bankTransferVerified: true,
                            recipientVerified: true,
                            transferredAmountPaise: amountPaise,
                            settlementReference: reference.trim(),
                            paidAt: timestamp
                        }
                    );

                    break;


                default:

                    throw new Error("Invalid finance action");

            }

            if (!mounted.current) return;

            if (
                action === "beginRefund" ||
                action === "beginSettlement"
            ) {

                setNotice(
                    result?.replayed
                        ? "Already processing. Do not initiate another transfer. Reconcile the existing bank transaction."
                        : "Processing recorded. Check the bank ledger and recipient before making any external transfer."
                );

            } else {

                setNotice(
                    "Operation recorded successfully."
                );

            }

            resetForm();

        } catch (error) {

            if (mounted.current) {

                setError(
                    error.response?.data?.message ||
                    "Operation could not be confirmed. Check the current status and bank ledger before retrying."
                );

            }

        } finally {

            lock.current = false;

            if (mounted.current) {

                setPending(false);
                refresh();

            }

        }

    }


    const busy = pending || loading;

    const transfer = TRANSFER_ACTIONS.includes(action);


    function actionButton(row, nextAction, danger = false) {

        return (

            <button
                type="button"
                className={danger ? "abf-danger" : ""}
                disabled={busy || Boolean(selected)}
                onClick={() => openAction(row, nextAction)}
            >

                {ACTION_LABELS[nextAction]}

            </button>

        );

    }


    return (

        <main className="abf-page">

            <header className="abf-header">

                <div>

                    <h1>Booking Finance</h1>

                    <p>
                        Manage workshop payments, refunds
                        and expert settlements.
                    </p>

                </div>

                <button
                    disabled={busy || Boolean(selected)}
                    onClick={refresh}
                >
                    Refresh
                </button>

            </header>


            <div className="abf-notice">

                All transfers are manual. A screenshot is not
                proof that funds reached the bank account.
                Verify the actual bank transaction before
                recording any financial action.

            </div>


            <nav className="abf-tabs">

                {Object.entries(TABS).map(([key, label]) => (

                    <button

                        key={key}

                        disabled={pending || Boolean(selected)}

                        aria-pressed={tab === key}

                        className={
                            tab === key ? "abf-active" : ""
                        }

                        onClick={() => changeTab(key)}

                    >

                        {label}

                    </button>

                ))}

            </nav>


            {notice && (

                <p className="abf-success" role="status">
                    {notice}
                </p>

            )}


            {error && (

                <p className="abf-error" role="alert">
                    {error}
                </p>

            )}


            {tab !== "payments" && (

                <label className="abf-filter">

                    Status

                    <select

                        value={filter}

                        disabled={busy || Boolean(selected)}

                        onChange={event => {

                            setRows([]);
                            setLoading(true);
                            setFilter(event.target.value);
                            setPage(1);

                        }}

                    >

                        {FILTERS[tab].map(value => (

                            <option key={value} value={value}>
                                {value.replaceAll("_", " ")}
                            </option>

                        ))}

                    </select>

                </label>

            )}


            {selected && (

                <section className="abf-panel">

                    <h2>

                        {action === "proof"
                            ? "Private payment proof"
                            : ACTION_LABELS[action]}

                    </h2>

                    <p>{selected.booking_reference}</p>

                    <p>
                        Expected amount:{" "}
                        <strong>
                            {money(selected.amount_paise)}
                        </strong>
                    </p>


                    {action === "proof" ? (

                        <>

                            {pending && <p>Loading proof...</p>}

                            {proofUrl && (

                                <img
                                    className="abf-proof"
                                    src={proofUrl}
                                    alt="Client-submitted payment proof"
                                />

                            )}

                        </>

                    ) : (

                        <form
                            className="abf-form"
                            onSubmit={submitAction}
                        >

                            {transfer && (

                                <>

                                    <label>

                                        Actual transaction amount (INR)

                                        <input
                                            required
                                            type="number"
                                            min="0.01"
                                            step="0.01"
                                            value={amount}
                                            disabled={pending}
                                            onChange={event => {
                                                setAmount(event.target.value);
                                                setConfirmed(false);
                                            }}
                                        />

                                    </label>


                                    <label>

                                        Actual bank transaction reference

                                        <input
                                            required
                                            maxLength={100}
                                            value={reference}
                                            disabled={pending}
                                            onChange={event => {
                                                setReference(event.target.value);
                                                setConfirmed(false);
                                            }}
                                        />

                                    </label>


                                    <label>

                                        Actual transaction time
                                        (your device's local time zone)

                                        <input
                                            required
                                            type="datetime-local"
                                            step="1"
                                            value={transactionTime}
                                            disabled={pending}
                                            onChange={event => {
                                                setTransactionTime(event.target.value);
                                                setConfirmed(false);
                                            }}
                                        />

                                    </label>

                                </>

                            )}


                            {action === "rejectPayment" && (

                                <label>

                                    Rejection reason

                                    <textarea
                                        required
                                        minLength={10}
                                        maxLength={1000}
                                        rows={4}
                                        value={reason}
                                        disabled={pending}
                                        onChange={event =>
                                            setReason(event.target.value)
                                        }
                                    />

                                </label>

                            )}


                            {[
                                "verifyRefund",
                                "verifySettlement"
                            ].includes(action) && (

                                <label className="abf-check">

                                    <input
                                        type="checkbox"
                                        checked={recipientVerified}
                                        disabled={pending}
                                        onChange={event =>
                                            setRecipientVerified(
                                                event.target.checked
                                            )
                                        }
                                    />

                                    I independently verified the
                                    correct recipient and account.

                                </label>

                            )}


                            <label className="abf-check">

                                <input
                                    type="checkbox"
                                    checked={confirmed}
                                    disabled={pending}
                                    onChange={event =>
                                        setConfirmed(
                                            event.target.checked
                                        )
                                    }
                                />

                                {transfer

                                    ? "I verified the actual completed bank transaction."

                                    : action === "rejectPayment"

                                        ? "I verified that the submitted payment was not received."

                                        : "I authorize this processing status change. This does not itself transfer money."

                                }

                            </label>


                            <button

                                type="submit"

                                className="abf-primary"

                                disabled={
                                    pending ||
                                    !confirmed ||
                                    (
                                        [
                                            "verifyRefund",
                                            "verifySettlement"
                                        ].includes(action) &&
                                        !recipientVerified
                                    )
                                }

                            >

                                {pending
                                    ? "Processing..."
                                    : "Confirm action"}

                            </button>

                        </form>

                    )}


                    <button
                        type="button"
                        disabled={pending}
                        onClick={resetForm}
                    >
                        Close
                    </button>

                </section>

            )}


            {loading ? (

                <p>Loading financial records...</p>

            ) : !rows.length ? (

                <section className="abf-panel">

                    <p>No records on this page.</p>

                </section>

            ) : (

                <div className="abf-records">

                    {rows.map(row => (

                        <article

                            className="abf-panel"

                            key={getId(tab, row)}

                        >

                            <div className="abf-record-header">

                                <div>

                                    <h3>{row.organization_name}</h3>

                                    <small>
                                        {row.booking_reference}
                                    </small>

                                </div>

                                <strong>
                                    {money(row.amount_paise)}
                                </strong>

                            </div>


                            <dl className="abf-details">

                                <dt>Status</dt>

                                <dd>
                                    {row.payment_status || row.status}
                                </dd>

                                {[
                                    ["Workshop", row.workshop_topic],
                                    ["Payment reference", row.payment_reference],
                                    ["Original payment", row.original_payment_reference],
                                    ["Refund reference", row.refund_reference],
                                    ["Settlement reference", row.settlement_reference],
                                    ["Expert ID", row.expert_id],
                                    ["Settlement type", row.settlement_type],
                                    ["Claimed by", row.claimed_by],
                                    ["Approved by", row.approved_by],
                                    ["Submitted", row.submitted_at && date(row.submitted_at)],
                                    ["Claimed", row.claimed_at && date(row.claimed_at)],
                                    ["Due date", row.due_at && date(row.due_at)],
                                    ["Processed", row.processed_at && date(row.processed_at)],
                                    ["Paid", row.paid_at && date(row.paid_at)],
                                    ["Workshop start", row.starts_at && date(row.starts_at)]

                                ].filter(([, value]) =>
                                    value != null && value !== ""
                                ).map(([label, value]) => (

                                    <div key={label}>
                                        <dt>{label}</dt>
                                        <dd>{value}</dd>
                                    </div>

                                ))}

                            </dl>


                            {row.overdue && (
                                <p className="abf-error">
                                    Processing deadline exceeded.
                                </p>
                            )}


                            <div className="abf-actions">

                                {tab === "payments" && (

                                    <>

                                        <button

                                            disabled={
                                                busy ||
                                                Boolean(selected)
                                            }

                                            onClick={() =>
                                                viewProof(row)
                                            }

                                        >
                                            View proof
                                        </button>

                                        {!row.workshop_start_passed &&
                                            actionButton(
                                                row,
                                                "approvePayment"
                                            )}

                                        {actionButton(
                                            row,
                                            "rejectPayment",
                                            true
                                        )}

                                    </>

                                )}


                                {tab === "refunds" && (

                                    <>

                                        {row.status === "pending" &&
                                            actionButton(
                                                row,
                                                "beginRefund"
                                            )}

                                        {row.status === "processing" &&
                                            actionButton(
                                                row,
                                                "verifyRefund"
                                            )}

                                    </>

                                )}


                                {tab === "settlements" && (

                                    <>

                                        {row.status === "pending" &&
                                            actionButton(
                                                row,
                                                "approveSettlement"
                                            )}

                                        {row.status === "approved" &&
                                            actionButton(
                                                row,
                                                "beginSettlement"
                                            )}

                                        {row.status === "processing" &&
                                            actionButton(
                                                row,
                                                "verifySettlement"
                                            )}

                                    </>

                                )}

                            </div>


                            {row.status === "processing" && (

                                <small>

                                    Reconcile the bank ledger before
                                    sending any funds. Do not repeat
                                    an existing transfer.

                                </small>

                            )}


                            {row.workshop_start_passed && (

                                <p className="abf-error">

                                    Workshop start has passed.
                                    Received funds require manual
                                    reconciliation. Do not reject
                                    a payment that was received.

                                </p>

                            )}


                            {row.status === "failed" && (

                                <p className="abf-error">

                                    Manual reconciliation required.
                                    Do not initiate another transfer.

                                </p>

                            )}

                        </article>

                    ))}

                </div>

            )}


            <footer className="abf-pagination">

                <button
                    disabled={
                        busy ||
                        Boolean(selected) ||
                        page === 1
                    }
                    onClick={() =>
                        setPage(value => value - 1)
                    }
                >
                    Previous
                </button>

                <span>Page {page}</span>

                <button
                    disabled={
                        busy ||
                        Boolean(selected) ||
                        rows.length < LIMIT ||
                        page >= 10000
                    }
                    onClick={() =>
                        setPage(value => value + 1)
                    }
                >
                    Next
                </button>

            </footer>

        </main>

    );

}