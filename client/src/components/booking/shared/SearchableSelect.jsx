import Select from "react-select";

const styles = {
    control: (base, state) => ({
        ...base,
        background: "transparent",
        borderColor: state.isFocused
            ? "#3b82f6"
            : "rgba(128,128,128,0.35)",
        boxShadow: "none",
        minHeight: 48,
        borderRadius: 8,
        cursor: "pointer"
    }),

    menu: (base) => ({
        ...base,
        background: "var(--expert-select-bg, #182824)",
        border: "1px solid rgba(128,128,128,0.25)",
        borderRadius: 8,
        zIndex: 50
    }),

    option: (base, state) => ({
        ...base,
        background: state.isSelected
            ? "#2563eb"
            : state.isFocused
                ? "rgba(59,130,246,0.18)"
                : "transparent",
        color: "#f1f5f9",
        cursor: "pointer"
    }),

    singleValue: (base) => ({
        ...base,
        color: "inherit"
    }),

    input: (base) => ({
        ...base,
        color: "inherit"
    }),

    placeholder: (base) => ({
        ...base,
        color: "#94a3b8"
    }),

    multiValue: (base) => ({
        ...base,
        background: "rgba(59,130,246,0.15)",
        borderRadius: 6
    }),

    multiValueLabel: (base) => ({
        ...base,
        color: "inherit"
    }),

    multiValueRemove: (base) => ({
        ...base,
        color: "inherit",
        cursor: "pointer"
    })
};

export default function SearchableSelect({
    options = [],
    value,
    onChange,
    placeholder = "Search...",
    multiple = false,
    disabled = false,
    maxSelections = 15,
    inputId
}) {
    return (
        <Select
            inputId={inputId}
            options={options}
            value={value}
            onChange={onChange}
            placeholder={placeholder}
            isMulti={multiple}
            isDisabled={disabled}
            isSearchable
            isClearable
            closeMenuOnSelect={!multiple}
            styles={styles}
            isOptionDisabled={() =>
                multiple &&
                (value?.length || 0) >= maxSelections
            }
            noOptionsMessage={() => "No matching results"}
        />
    );
}