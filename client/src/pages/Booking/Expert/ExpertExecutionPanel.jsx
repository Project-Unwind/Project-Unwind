import {
    useEffect,
    useRef,
    useState
} from "react";

import {
    useExpertBookingMutation
} from "../../../hooks/booking/useExpertBooking";

import {
    formatBookingDate,
    formatBookingPrice,
    BookingError
} from "./ExpertBookingShared";


const EXECUTION_STATUSES = [
    "confirmed",
    "in_progress",
    "completed"
];


function istDate(value) {

    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date(value));

}


export default function ExpertExecutionPanel({

    booking,
    reference,
    onUpdated

}) {

    const mutation = useExpertBookingMutation();

    const [now, setNow] = useState(() => Date.now());

    const [action, setAction] = useState("");

    const [method, setMethod] = useState("cash");

    const [transactionReference, setTransactionReference] =
        useState("");

    const [confirmed, setConfirmed] = useState(false);

    const submissionKey = useRef(null);


    useEffect(() => {

        const timer = setInterval(
            () => setNow(Date.now()),
            1000
        );

        return () => clearInterval(timer);

    }, []);


    if (!EXECUTION_STATUSES.includes(booking.status)) {
        return null;
    }


    const price = Number(booking.final_price_paise);

    if (![10000, 50000].includes(price)) {

        return (
            <section className="eb-panel">
                <h2>Workshop execution</h2>
                <p role="alert">
                    Invalid workshop pricing.
                    Contact Unwind before proceeding.
                </p>
            </section>
        );

    }


    const advance = Math.round(price * 0.30);

    const balance = price - advance;

    const settlement = Math.round(price * 0.10);

    const earnings = Math.round(price * 0.80);

    const startsAt = new Date(booking.starts_at).getTime();

    const endsAt = new Date(booking.ends_at).getTime();

    const arrived = Boolean(booking.expert_arrived_at);

    const balanceReceived = Boolean(booking.balance_received_at);

    const started = Boolean(booking.workshop_started_at);

    const completed = booking.status === "completed";

    const isConfirmed = booking.status === "confirmed";


    const canArrive =

        isConfirmed &&
        !arrived &&
        Number.isFinite(startsAt) &&
        istDate(now) === istDate(startsAt) &&
        now < endsAt;


    const canCollect =

        isConfirmed &&
        arrived &&
        !balanceReceived &&
        now < endsAt;


    const canStart =

        isConfirmed &&
        arrived &&
        balanceReceived &&
        !started &&
        now >= startsAt &&
        now < endsAt;


    const canComplete =

        booking.status === "in_progress" &&
        started &&
        balanceReceived &&
        now >= endsAt;


    const allowedActions = {

        arrive: canArrive,

        balance: canCollect,

        start: canStart,

        complete: canComplete

    };


    const referenceValid =

        method === "cash" ||

        /^[A-Za-z0-9-]{6,100}$/.test(
            transactionReference.trim()
        );


    function openAction(nextAction) {

        mutation.clearError();

        setConfirmed(false);

        setAction(nextAction);

    }


    function resetAction() {

        setAction("");

        setConfirmed(false);

        mutation.clearError();

    }


    async function handleAction(event) {

        event.preventDefault();

        if (

            mutation.pending ||

            !confirmed ||

            !allowedActions[action]

        ) {
            return;
        }

        let result;

        if (action === "arrive") {

            result = await mutation.arrive(reference);

        } else if (action === "balance") {

            if (!referenceValid) return;

            submissionKey.current ??= crypto.randomUUID();

            const payload = {

                paymentReceived: true,

                amountPaise: balance,

                paymentMethod: method,

                idempotencyKey: submissionKey.current

            };

            if (method !== "cash") {

                payload.paymentReference =
                    transactionReference.trim();

            }

            result = await mutation.acknowledgeBalance(
                reference,
                payload
            );

        } else if (action === "start") {

            result = await mutation.startWorkshop(reference);

        } else if (action === "complete") {

            result = await mutation.completeWorkshop(reference);

        }


        if (result) {

            submissionKey.current = null;

            setTransactionReference("");

            resetAction();

        }

        onUpdated?.();

    }


    const steps = [

        {
            title: "Advance payment verified",
            done: true,
            description:
                `${formatBookingPrice(advance)} received by Unwind`
        },

        {
            title: "Arrival at venue",
            done: arrived,
            date: booking.expert_arrived_at,
            action: "arrive",
            button: "Confirm arrival",
            description:
                "Available on the scheduled workshop day."
        },

        {
            title: "Collect remaining payment",
            done: balanceReceived,
            date: booking.balance_received_at,
            action: "balance",
            button: "Record balance payment",
            description:
                `${formatBookingPrice(balance)} payable directly to you.`
        },

        {
            title: "Start workshop",
            done: started,
            date: booking.workshop_started_at,
            action: "start",
            button: "Start workshop",
            description:
                "Requires arrival, payment and scheduled start time."
        },

        {
            title: "Complete workshop",
            done: completed,
            date: booking.completed_at,
            action: "complete",
            button: "Complete workshop",
            description:
                "Available after the scheduled end time."
        }

    ];


    const confirmationText = {

        arrive:
            "I confirm that I have physically arrived at the workshop venue.",

        balance:
            `I confirm that I have received the full ${formatBookingPrice(balance)} balance from the client.`,

        start:
            "I confirm that the workshop is now commencing.",

        complete:
            "I confirm that the workshop has been successfully completed."

    };


    return (

        <section className="eb-panel eb-execution-panel">

            <h2>Workshop execution</h2>

            <div className="eb-execution-finances">

                {[
                    ["Workshop fee", price],
                    ["Direct venue payment", balance],
                    ["Settlement from Unwind", settlement],
                    ["Total expert entitlement", earnings]
                ].map(([label, amount]) => (

                    <div key={label}>

                        <span>{label}</span>

                        <strong>
                            {formatBookingPrice(amount)}
                        </strong>

                    </div>

                ))}

            </div>


            <div className="eb-execution-steps">

                {steps.map((step, index) => (

                    <article

                        key={step.title}

                        className={
                            `eb-execution-step ${
                                step.done ? "is-complete" : ""
                            }`
                        }

                    >

                        <span className="eb-execution-number">

                            {step.done ? "✓" : index + 1}

                        </span>

                        <div className="eb-execution-content">

                            <strong>{step.title}</strong>

                            <p>{step.description}</p>

                            {step.date && (

                                <small>
                                    {formatBookingDate(step.date)}
                                </small>

                            )}

                            {!step.done && step.action && (

                                <button

                                    type="button"

                                    className="eb-primary-button"

                                    disabled={

                                        mutation.pending ||

                                        Boolean(action) ||

                                        !allowedActions[step.action]

                                    }

                                    onClick={() =>
                                        openAction(step.action)
                                    }

                                >

                                    {step.button}

                                </button>

                            )}

                        </div>

                    </article>

                ))}

            </div>


            <BookingError message={mutation.error} />


            {action && (

                <form

                    className="eb-action-confirmation"

                    onSubmit={handleAction}

                >

                    <h3>Confirm workshop action</h3>

                    {action === "balance" && (

                        <>

                            <p>

                                Amount to acknowledge:{" "}

                                <strong>
                                    {formatBookingPrice(balance)}
                                </strong>

                            </p>

                            <label>

                                Payment method

                                <select

                                    value={method}

                                    disabled={mutation.pending}

                                    onChange={event => {

                                        setMethod(event.target.value);

                                        setTransactionReference("");

                                        setConfirmed(false);

                                        submissionKey.current = null;

                                    }}

                                >

                                    <option value="cash">
                                        Cash
                                    </option>

                                    <option value="upi">
                                        UPI
                                    </option>

                                    <option value="bank_transfer">
                                        Bank transfer
                                    </option>

                                </select>

                            </label>


                            {method !== "cash" && (

                                <label>

                                    Transaction reference

                                    <input

                                        type="text"

                                        required

                                        minLength={6}

                                        maxLength={100}

                                        pattern="[A-Za-z0-9-]{6,100}"

                                        value={transactionReference}

                                        disabled={mutation.pending}

                                        onChange={event => {

                                            setTransactionReference(
                                                event.target.value
                                            );

                                            setConfirmed(false);

                                            submissionKey.current = null;

                                        }}

                                    />

                                </label>

                            )}

                        </>

                    )}


                    <label className="eb-execution-checkbox">

                        <input

                            type="checkbox"

                            checked={confirmed}

                            disabled={mutation.pending}

                            onChange={event =>
                                setConfirmed(event.target.checked)
                            }

                        />

                        <span>{confirmationText[action]}</span>

                    </label>


                    <div className="eb-actions">

                        <button

                            type="submit"

                            className="eb-primary-button"

                            disabled={

                                mutation.pending ||

                                !confirmed ||

                                !allowedActions[action] ||

                                (
                                    action === "balance" &&
                                    !referenceValid
                                )

                            }

                        >

                            {mutation.pending
                                ? "Processing..."
                                : "Confirm"}

                        </button>

                        <button

                            type="button"

                            disabled={mutation.pending}

                            onClick={resetAction}

                        >

                            Go back

                        </button>

                    </div>

                </form>

            )}


            {completed && (

                <div className="eb-execution-settlement">

                    <strong>Workshop completed</strong>

                    <p>

                        Settlement entitlement:{" "}

                        {formatBookingPrice(settlement)}

                    </p>

                    <p>

                        Unwind will process the applicable
                        settlement within five business days.

                    </p>

                </div>

            )}

        </section>

    );

}