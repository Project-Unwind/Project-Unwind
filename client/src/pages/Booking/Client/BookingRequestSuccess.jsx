import {
    Link,
    useParams
} from "react-router-dom";

import { CheckCircle } from "lucide-react";

import {
    useClientBooking
} from "../../../hooks/booking/useClientBooking";

import {
    useBookingTitle
} from "../../../hooks/booking/usePublicBooking";

import {
    BookingState
} from "../Public/PublicBookingShared";

import {
    ClientBookingShell,
    CLIENT_BOOKINGS_PATH,
    BookingStatus,
    formatBookingDate,
    RecordList
} from "./ClientBookingShared";


export default function BookingRequestSuccess() {

    const { bookingReference } = useParams();

    const resource = useClientBooking(bookingReference);

    useBookingTitle("Workshop request submitted");

    const booking = resource.data;

    return (
        <ClientBookingShell>

            <BookingState
                loading={resource.loading}
                error={resource.error}
                retry={resource.retry}
            >

                {booking && (
                    <section className="cb-panel cb-success">

                        <CheckCircle size={56} />

                        <h1>Workshop request submitted</h1>

                        <p>
                            Your request has been recorded.
                            You can track its current status
                            from My Bookings.
                        </p>

                        <div className="cb-reference">
                            {booking.booking_reference}
                        </div>

                        <BookingStatus status={booking.status} />

                        <RecordList records={[
                            ["Expert", booking.expert_name],
                            ["Workshop", booking.workshop_topic],
                            ["Organization", booking.organization_name],
                            ["Preferred schedule",
                                formatBookingDate(booking.starts_at)]
                        ]} />

                        <p className="cb-note">
                            Submission does not confirm
                            a reservation. No payment
                            has been collected.
                        </p>

                        <div className="cb-actions">

                            <Link
                                className="pb-button"
                                to={`${CLIENT_BOOKINGS_PATH}/${bookingReference}`}
                            >
                                View booking details
                            </Link>

                            <Link
                                className="pb-button pb-button-outline"
                                to={CLIENT_BOOKINGS_PATH}
                            >
                                My bookings
                            </Link>

                        </div>

                    </section>
                )}

            </BookingState>

        </ClientBookingShell>
    );

}