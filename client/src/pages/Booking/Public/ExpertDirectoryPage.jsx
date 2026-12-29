import {
    useCallback,
    useState
} from "react";

import {
    Search,
    SlidersHorizontal,
    UsersRound,
    ChevronLeft,
    ChevronRight
} from "lucide-react";

import {
    getPublicExperts
} from "../../../services/booking/publicBooking.service";

import {
    BookingShell,
    BookingState,
    ExpertCard
} from "./PublicBookingShared";

import {
    useBookingResource,
    useBookingTitle
} from "../../../hooks/booking/usePublicBooking";


const EMPTY_FILTERS = {

    search: "",

    category: "",

    city: "",

    language: ""

};


export default function ExpertDirectoryPage() {

    useBookingTitle(
    "Explore Wellness Experts",
    "Discover wellness professionals, explore their qualifications, areas of expertise and indicative workshop availability on Unwind."
);


    const [draft, setDraft] = useState(EMPTY_FILTERS);

    const [filters, setFilters] = useState(EMPTY_FILTERS);

    const [page, setPage] = useState(1);


    const loadExperts = useCallback(

        signal => getPublicExperts({

            ...filters,

            page,

            limit: 12

        }, signal),

        [filters, page]

    );


    const resource = useBookingResource(loadExperts);


    const updateFilter = event => {

        const { name, value } = event.target;

        setDraft(current => ({

            ...current,

            [name]: value

        }));

    };


    const applyFilters = event => {

        event.preventDefault();

        setPage(1);

        setFilters(

            Object.fromEntries(

                Object.entries(draft).map(

                    ([key, value]) => [key, value.trim()]

                )

            )

        );

    };


    const resetFilters = () => {

        setDraft(EMPTY_FILTERS);

        setFilters(EMPTY_FILTERS);

        setPage(1);

    };


    const experts = resource.data?.experts ?? [];

    const pagination = resource.data?.pagination;


    return (

        <BookingShell>

            <section className="pb-page-heading">

                <span className="pb-eyebrow">
                    EXPERT DISCOVERY
                </span>

                <h1>Find your wellness expert.</h1>

                <p>

                    Explore professional backgrounds,
                    areas of expertise and workshop availability.

                </p>

            </section>


            <form
                className="pb-filters"
                onSubmit={applyFilters}
            >

                <div className="pb-filter-heading">

                    <SlidersHorizontal size={20} />

                    <strong>Search and filter</strong>

                </div>

                <div className="pb-filter-grid">

                    <label>

                        Search

                        <input
                            name="search"
                            value={draft.search}
                            onChange={updateFilter}
                            placeholder="Name or expertise"
                            maxLength={100}
                        />

                    </label>

                    <label>

                        Professional category

                        <input
                            name="category"
                            value={draft.category}
                            onChange={updateFilter}
                            placeholder="Professional category"
                            maxLength={100}
                        />

                    </label>

                    <label>

                        City

                        <input
                            name="city"
                            value={draft.city}
                            onChange={updateFilter}
                            placeholder="e.g. Mumbai"
                            maxLength={100}
                        />

                    </label>

                    <label>

                        Language

                        <input
                            name="language"
                            value={draft.language}
                            onChange={updateFilter}
                            placeholder="e.g. English"
                            maxLength={50}
                        />

                    </label>

                </div>

                <div className="pb-actions">

                    <button
                        className="pb-button"
                        type="submit"
                    >

                        <Search size={17} />

                        Search experts

                    </button>

                    <button
                        className="pb-button pb-button-outline"
                        type="button"
                        onClick={resetFilters}
                    >

                        Reset filters

                    </button>

                </div>

            </form>


            <BookingState {...resource}>

                {resource.data && (

                    <>

                        <p
                            className="pb-result-count"
                            aria-live="polite"
                        >

                            {pagination?.total ?? 0} experts found

                        </p>

                        {experts.length === 0 ? (

                            <div className="pb-state">

                                <UsersRound size={44} />

                                <h2>No experts found</h2>

                                <p>

                                    No published experts match your
                                    current search. Try different
                                    filters or check back later.

                                </p>

                                <button
                                    className="pb-button pb-button-outline"
                                    onClick={resetFilters}
                                >

                                    Clear filters

                                </button>

                            </div>

                        ) : (

                            <div className="pb-grid">

                                {experts.map(expert => (

                                    <ExpertCard
                                        key={expert.expert_id}
                                        expert={expert}
                                    />

                                ))}

                            </div>

                        )}


                        {pagination?.totalPages > 1 && (

                            <div className="pb-pagination">

                                <button
                                    className="pb-button pb-button-outline"
                                    disabled={page <= 1}
                                    onClick={() => setPage(value => value - 1)}
                                >

                                    <ChevronLeft size={18} />

                                    Previous

                                </button>

                                <span>

                                    Page {page} of {pagination.totalPages}

                                </span>

                                <button
                                    className="pb-button pb-button-outline"
                                    disabled={page >= pagination.totalPages}
                                    onClick={() => setPage(value => value + 1)}
                                >

                                    Next

                                    <ChevronRight size={18} />

                                </button>

                            </div>

                        )}

                    </>

                )}

            </BookingState>

        </BookingShell>

    );

}