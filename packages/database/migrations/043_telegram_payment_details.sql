-- Sharing payment and account labels in the verified chat requires a separate opt-in.
ALTER TABLE finance_telegram
    ADD COLUMN payment_details boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT telegram_payment_details_need_photos CHECK (NOT payment_details OR photo_token IS NOT NULL);
