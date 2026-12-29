import {
    ExpertBookingList
} from "./ExpertBookingRequestsPage";

import {
    CLOSED_STATUSES
} from "./ExpertBookingShared";


export default function ExpertBookingHistoryPage() {

    return (
        <ExpertBookingList
            title="Booking history"
            description="Access completed workshops, rejected requests and closed engagements."
            statuses={CLOSED_STATUSES}
        />
    );

}