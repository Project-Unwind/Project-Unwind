import {
    ExpertBookingList
} from "./ExpertBookingRequestsPage";

import {
    ACTIVE_STATUSES
} from "./ExpertBookingShared";


export default function ExpertActiveBookingsPage() {

    return (
        <ExpertBookingList
            title="Active bookings"
            description="Manage accepted requests and ongoing workshop engagements."
            statuses={ACTIVE_STATUSES}
        />
    );

}