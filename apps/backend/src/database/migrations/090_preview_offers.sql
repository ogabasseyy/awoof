-- Empty by default. Synthetic preview only. Replace a policy by creating a new offer ID.
CREATE TABLE preview_offers (
    id uuid PRIMARY KEY,
    vendor_id uuid NOT NULL REFERENCES vendors(id),
    origin text NOT NULL,
    purpose text NOT NULL,
    policy jsonb NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    UNIQUE (vendor_id, id)
);
CREATE FUNCTION preview_offer_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (to_jsonb(NEW) - 'enabled') IS DISTINCT FROM (to_jsonb(OLD) - 'enabled') THEN
        RAISE EXCEPTION 'Create a new offer version';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER preview_offer_version BEFORE UPDATE ON preview_offers
FOR EACH ROW EXECUTE FUNCTION preview_offer_version_guard();

CREATE TABLE preview_benefits (
    vendor_id uuid NOT NULL,
    reference uuid NOT NULL,
    offer_id uuid NOT NULL,
    assertion_id uuid UNIQUE NOT NULL REFERENCES merchant_assertion_receipts(assertion_id),
    voucher_subject uuid,
    UNIQUE (offer_id, voucher_subject),
    request jsonb NOT NULL,
    payable_kobo bigint CHECK (payable_kobo >= 0),
    expires_at timestamptz NOT NULL,
    state text NOT NULL CHECK (state IN ('authorized','active','redeemed','cancelled','refunded')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    redeemed_at timestamptz,
    closed_at timestamptz,
    PRIMARY KEY (vendor_id, reference),
    FOREIGN KEY (vendor_id, offer_id) REFERENCES preview_offers(vendor_id,id)
);
