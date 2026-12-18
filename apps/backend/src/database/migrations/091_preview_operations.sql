ALTER TABLE preview_benefits ADD COLUMN presentation_hash text UNIQUE,
    ADD COLUMN presentation_until timestamptz,
    ADD COLUMN refunded_kobo bigint NOT NULL DEFAULT 0
      CHECK (refunded_kobo >= 0 AND refunded_kobo <= COALESCE(payable_kobo,0));

CREATE TABLE preview_reports (
    vendor_id uuid NOT NULL,
    reference uuid NOT NULL,
    event_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('redeem','refund')),
    amount_kobo bigint NOT NULL CHECK (amount_kobo >= 0),
    reported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (vendor_id,event_id),
    FOREIGN KEY (vendor_id,reference) REFERENCES preview_benefits(vendor_id,reference)
);
CREATE UNIQUE INDEX preview_one_charge ON preview_reports(vendor_id,reference) WHERE kind='redeem';
CREATE INDEX preview_renewals ON preview_benefits(offer_id,expires_at) WHERE state='active';
