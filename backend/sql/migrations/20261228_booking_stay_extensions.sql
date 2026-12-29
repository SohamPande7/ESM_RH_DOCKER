BEGIN;

CREATE TABLE IF NOT EXISTS public.booking_stay_extensions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key UUID UNIQUE,
    booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
    scope_type TEXT NOT NULL CHECK (scope_type IN ('ROOM', 'BED')),
    room_id UUID NOT NULL REFERENCES public.rooms(id),
    allotment_ids UUID[] NOT NULL,
    bed_ids UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    previous_check_in_date DATE NOT NULL,
    previous_check_in_time TEXT NOT NULL,
    previous_check_out_date DATE NOT NULL,
    previous_check_out_time TEXT NOT NULL,
    extension_start_date DATE NOT NULL,
    extension_start_time TEXT NOT NULL,
    new_check_out_date DATE NOT NULL,
    new_check_out_time TEXT NOT NULL,
    previous_days INTEGER NOT NULL CHECK (previous_days > 0),
    new_days INTEGER NOT NULL CHECK (new_days > 0),
    previous_total_amount NUMERIC(12, 2) CHECK (previous_total_amount IS NULL OR previous_total_amount >= 0),
    new_total_amount NUMERIC(12, 2) CHECK (new_total_amount IS NULL OR new_total_amount >= 0),
    delta_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    payment_id UUID REFERENCES public.payments(id),
    payment_amount NUMERIC(12, 2) CHECK (payment_amount IS NULL OR payment_amount > 0),
    remarks TEXT,
    extended_by UUID NOT NULL REFERENCES public.users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS booking_stay_extensions_booking_idx
    ON public.booking_stay_extensions (booking_id, created_at DESC);

COMMIT;
