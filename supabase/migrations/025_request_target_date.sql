-- Add optional target_date to price_review_requests.
-- OT uses it to communicate to Compras A when they need the price by.
-- No RLS changes — table already secured by is_org_member() policy (mig 023).

alter table price_review_requests
  add column if not exists target_date date;
