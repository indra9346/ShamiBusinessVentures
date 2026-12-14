-- TDS deductions, challans and the quarterly Form 26Q sheet (client, 14 Dec 2026, with the CA's "TDS-challans" sheet:
-- "implement this accurately … like how the official zoho and other firms maintain").
--
-- Three tables, head office (admin) only:
--   tds_deductees   the people and firms tax is deducted from (PAN, deductee code as in the CA's sheet, address).
--   tds_deductions  one row per payment with TDS (the sheet's "Annexure"): amount paid, section, rate, TDS, dates.
--   tds_challans    one row per challan paid at the bank (the sheet's "Challan"): BSR code, date, serial, amounts.
-- A deduction is linked to the challan that paid it; tds_save_challan does that in one step and adds up the challan
-- from its deductions, so the two sheets always agree. Nothing is ever deleted: rows are marked removed with a reason.
--
-- Only adds. Safe to run twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.tds_deductees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 75),
  pan text NOT NULL DEFAULT '' CHECK (pan = '' OR pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$' OR pan IN ('PANNOTAVBL', 'PANAPPLIED', 'PANINVALID')),
  -- The CA's sheet: 01 Individual, 03 HUF, 05 Firm, 07 AOP, 08 AOP (Trust), 10 BOI, 11 Co-operative, 12/13/14 Company
  -- (public interest / not public interest / private), 16 Local authority.
  deductee_code text NOT NULL DEFAULT '01' CHECK (deductee_code IN ('01', '03', '05', '07', '08', '10', '11', '12', '13', '14', '16')),
  address1 text NOT NULL DEFAULT '',
  address2 text NOT NULL DEFAULT '',
  state_code text NOT NULL DEFAULT '' CHECK (state_code = '' OR state_code ~ '^[0-9]{2}$'),
  pin text NOT NULL DEFAULT '' CHECK (pin = '' OR pin ~ '^[1-9][0-9]{5}$'),
  email text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  default_section text NOT NULL DEFAULT '',
  certificate_no text NOT NULL DEFAULT '',
  certificate_rate numeric(7,4) CHECK (certificate_rate IS NULL OR (certificate_rate >= 0 AND certificate_rate <= 100)),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'partner', 'vendor')),
  source_id text NOT NULL DEFAULT '',
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS tds_deductees_source_uidx ON public.tds_deductees (source, source_id) WHERE source <> 'manual' AND archived_at IS NULL;

CREATE TABLE IF NOT EXISTS public.tds_challans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  section_code text NOT NULL,
  tds numeric(14,2) NOT NULL DEFAULT 0 CHECK (tds >= 0),
  surcharge numeric(14,2) NOT NULL DEFAULT 0 CHECK (surcharge >= 0),
  education_cess numeric(14,2) NOT NULL DEFAULT 0 CHECK (education_cess >= 0),
  higher_cess numeric(14,2) NOT NULL DEFAULT 0 CHECK (higher_cess >= 0),
  interest numeric(14,2) NOT NULL DEFAULT 0 CHECK (interest >= 0),
  other numeric(14,2) NOT NULL DEFAULT 0 CHECK (other >= 0),
  fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (fee >= 0),
  cheque_no text NOT NULL DEFAULT '',
  bsr_code text NOT NULL CHECK (bsr_code ~ '^[0-9]{7}$'),
  deposited_on date NOT NULL,
  challan_serial text NOT NULL CHECK (challan_serial ~ '^[0-9]{5}$'),
  book_entry boolean NOT NULL DEFAULT false,
  minor_head text NOT NULL DEFAULT '200' CHECK (minor_head IN ('200', '400')),
  cin text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  created_by uuid DEFAULT auth.uid(),
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  removed_by_name text NOT NULL DEFAULT '',
  remove_reason text NOT NULL DEFAULT ''
);
-- The same challan (BSR code + date + serial) cannot be entered twice.
CREATE UNIQUE INDEX IF NOT EXISTS tds_challans_cin_uidx ON public.tds_challans (bsr_code, deposited_on, challan_serial) WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.tds_deductions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deductee_id uuid NOT NULL REFERENCES public.tds_deductees(id),
  section_code text NOT NULL,
  amount_paid numeric(14,2) NOT NULL CHECK (amount_paid > 0),
  paid_on date NOT NULL,
  deducted_on date NOT NULL,
  rate numeric(7,4) NOT NULL CHECK (rate >= 0 AND rate <= 100),
  tds numeric(14,2) NOT NULL CHECK (tds >= 0),
  surcharge numeric(14,2) NOT NULL DEFAULT 0 CHECK (surcharge >= 0),
  education_cess numeric(14,2) NOT NULL DEFAULT 0 CHECK (education_cess >= 0),
  higher_cess numeric(14,2) NOT NULL DEFAULT 0 CHECK (higher_cess >= 0),
  -- Blank = normal deduction; the codes the CA's sheet accepts (A = certificate u/s 197, B = declaration u/s 197A, …).
  reason text NOT NULL DEFAULT '' CHECK (reason IN ('', 'A', 'B', 'C', 'T', 'Y', 'S', 'Z', 'R', 'N', 'D', 'O', 'M', 'E', 'P', 'Q')),
  certificate_no text NOT NULL DEFAULT '',
  reference_no text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'partner_payout')),
  source_id text NOT NULL DEFAULT '',
  challan_id uuid REFERENCES public.tds_challans(id),
  created_by uuid DEFAULT auth.uid(),
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  removed_by_name text NOT NULL DEFAULT '',
  remove_reason text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS tds_deductions_paid_on_idx ON public.tds_deductions (paid_on) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS tds_deductions_challan_idx ON public.tds_deductions (challan_id);
-- One deduction per partner payout.
CREATE UNIQUE INDEX IF NOT EXISTS tds_deductions_source_uidx ON public.tds_deductions (source, source_id) WHERE source <> 'manual' AND removed_at IS NULL;

ALTER TABLE public.tds_deductees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tds_deductions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tds_challans ENABLE ROW LEVEL SECURITY;

-- Head office reads and writes deductees and deductions; challans change only through the functions below.
DROP POLICY IF EXISTS tds_deductees_admin ON public.tds_deductees;
CREATE POLICY tds_deductees_admin ON public.tds_deductees FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS tds_deductions_admin ON public.tds_deductions;
CREATE POLICY tds_deductions_admin ON public.tds_deductions FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS tds_challans_admin_read ON public.tds_challans;
CREATE POLICY tds_challans_admin_read ON public.tds_challans FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

REVOKE ALL ON public.tds_deductees, public.tds_deductions, public.tds_challans FROM anon;
-- Nothing is ever deleted, and challans change only through tds_save_challan / tds_remove_challan.
REVOKE DELETE, TRUNCATE ON public.tds_deductees, public.tds_deductions, public.tds_challans FROM authenticated;
REVOKE INSERT, UPDATE ON public.tds_challans FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tds_deductees, public.tds_deductions TO authenticated;
GRANT SELECT ON public.tds_challans TO authenticated;

-- A deduction already paid by a challan keeps its amounts: unlink it (or remove the challan) first.
CREATE OR REPLACE FUNCTION public.tds_deductions_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  IF current_setting('tds.from_challan', true) = 'on' THEN
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF OLD.challan_id IS NOT NULL AND (
       NEW.challan_id IS DISTINCT FROM OLD.challan_id OR NEW.section_code <> OLD.section_code OR NEW.tds <> OLD.tds
       OR NEW.surcharge <> OLD.surcharge OR NEW.education_cess <> OLD.education_cess OR NEW.higher_cess <> OLD.higher_cess
       OR (NEW.removed_at IS NOT NULL AND OLD.removed_at IS NULL)) THEN
    RAISE EXCEPTION 'This deduction is paid by a challan. Remove it from the challan first.';
  END IF;
  IF OLD.challan_id IS NULL AND NEW.challan_id IS NOT NULL THEN
    RAISE EXCEPTION 'Add deductions to a challan from the Challans tab';
  END IF;
  IF OLD.removed_at IS NOT NULL AND NEW.removed_at IS NULL THEN
    RAISE EXCEPTION 'A removed deduction cannot be brought back; add it again';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS tds_deductions_guard ON public.tds_deductions;
CREATE TRIGGER tds_deductions_guard BEFORE UPDATE ON public.tds_deductions FOR EACH ROW EXECUTE FUNCTION public.tds_deductions_guard();

CREATE OR REPLACE FUNCTION public.tds_deductions_insert_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  IF NEW.challan_id IS NOT NULL THEN RAISE EXCEPTION 'Add deductions to a challan from the Challans tab'; END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS tds_deductions_insert_guard ON public.tds_deductions;
CREATE TRIGGER tds_deductions_insert_guard BEFORE INSERT ON public.tds_deductions FOR EACH ROW EXECUTE FUNCTION public.tds_deductions_insert_guard();

/**
 * Saves a challan (new when _id is null) and the deductions it pays. Every deduction must be of the challan's section,
 * not removed and not paid by another challan. TDS, surcharge and cess on the challan are the deductions' totals;
 * interest, fee and other are what the admin typed. Deductions left out of an edited challan are unlinked.
 */
CREATE OR REPLACE FUNCTION public.tds_save_challan(_id uuid, _challan jsonb, _deduction_ids uuid[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  me uuid := auth.uid();
  my_name text;
  sec text := btrim(coalesce(_challan->>'section_code', ''));
  cid uuid := _id;
  bad int;
  t record;
BEGIN
  IF me IS NULL OR NOT public.has_role(me, 'admin') THEN RAISE EXCEPTION 'Only head office can record TDS challans'; END IF;
  IF coalesce(array_length(_deduction_ids, 1), 0) = 0 THEN RAISE EXCEPTION 'Tick the deductions this challan pays'; END IF;
  IF sec = '' THEN RAISE EXCEPTION 'Choose the section'; END IF;
  SELECT coalesce(nullif(btrim(full_name), ''), 'Admin') INTO my_name FROM public.profiles WHERE id = me;

  IF cid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.tds_challans WHERE id = cid AND removed_at IS NULL FOR UPDATE) THEN
    RAISE EXCEPTION 'Challan not found';
  END IF;
  PERFORM 1 FROM public.tds_deductions WHERE id = ANY(_deduction_ids) FOR UPDATE;
  SELECT count(*) INTO bad FROM unnest(_deduction_ids) AS x(id)
    LEFT JOIN public.tds_deductions d ON d.id = x.id
   WHERE d.id IS NULL OR d.removed_at IS NOT NULL OR d.section_code <> sec
      OR (d.challan_id IS NOT NULL AND d.challan_id IS DISTINCT FROM cid);
  IF bad > 0 THEN
    RAISE EXCEPTION 'Some ticked deductions are of another section, removed, or already paid by another challan';
  END IF;

  SELECT coalesce(sum(tds), 0) AS tds, coalesce(sum(surcharge), 0) AS surcharge, coalesce(sum(education_cess), 0) AS cess,
         coalesce(sum(higher_cess), 0) AS hcess
    INTO t FROM public.tds_deductions WHERE id = ANY(_deduction_ids);

  IF cid IS NULL THEN
    INSERT INTO public.tds_challans (section_code, tds, surcharge, education_cess, higher_cess, interest, other, fee, cheque_no, bsr_code,
      deposited_on, challan_serial, book_entry, minor_head, cin, note, created_by, created_by_name)
    VALUES (sec, t.tds, t.surcharge, t.cess, t.hcess,
      coalesce((_challan->>'interest')::numeric, 0), coalesce((_challan->>'other')::numeric, 0), coalesce((_challan->>'fee')::numeric, 0),
      btrim(coalesce(_challan->>'cheque_no', '')), btrim(coalesce(_challan->>'bsr_code', '')), (_challan->>'deposited_on')::date,
      btrim(coalesce(_challan->>'challan_serial', '')), coalesce((_challan->>'book_entry')::boolean, false),
      coalesce(nullif(_challan->>'minor_head', ''), '200'), btrim(coalesce(_challan->>'cin', '')), btrim(coalesce(_challan->>'note', '')), me, my_name)
    RETURNING id INTO cid;
  ELSE
    UPDATE public.tds_challans SET section_code = sec, tds = t.tds, surcharge = t.surcharge, education_cess = t.cess, higher_cess = t.hcess,
      interest = coalesce((_challan->>'interest')::numeric, 0), other = coalesce((_challan->>'other')::numeric, 0),
      fee = coalesce((_challan->>'fee')::numeric, 0), cheque_no = btrim(coalesce(_challan->>'cheque_no', '')),
      bsr_code = btrim(coalesce(_challan->>'bsr_code', '')), deposited_on = (_challan->>'deposited_on')::date,
      challan_serial = btrim(coalesce(_challan->>'challan_serial', '')), book_entry = coalesce((_challan->>'book_entry')::boolean, false),
      minor_head = coalesce(nullif(_challan->>'minor_head', ''), '200'), cin = btrim(coalesce(_challan->>'cin', '')),
      note = btrim(coalesce(_challan->>'note', '')), updated_at = now()
    WHERE id = cid;
  END IF;

  PERFORM set_config('tds.from_challan', 'on', true);
  UPDATE public.tds_deductions SET challan_id = NULL WHERE challan_id = cid AND NOT (id = ANY(_deduction_ids));
  UPDATE public.tds_deductions SET challan_id = cid WHERE id = ANY(_deduction_ids);
  PERFORM set_config('tds.from_challan', 'off', true);
  RETURN cid;
END $function$;

/** Marks a challan removed (with a reason) and frees its deductions to be paid by another challan. */
CREATE OR REPLACE FUNCTION public.tds_remove_challan(_id uuid, _reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  me uuid := auth.uid();
  my_name text;
BEGIN
  IF me IS NULL OR NOT public.has_role(me, 'admin') THEN RAISE EXCEPTION 'Only head office can remove TDS challans'; END IF;
  IF length(btrim(coalesce(_reason, ''))) < 3 THEN RAISE EXCEPTION 'Write why this challan is removed'; END IF;
  SELECT coalesce(nullif(btrim(full_name), ''), 'Admin') INTO my_name FROM public.profiles WHERE id = me;
  UPDATE public.tds_challans SET removed_at = now(), removed_by_name = my_name, remove_reason = btrim(_reason), updated_at = now()
   WHERE id = _id AND removed_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM set_config('tds.from_challan', 'on', true);
  UPDATE public.tds_deductions SET challan_id = NULL WHERE challan_id = _id;
  PERFORM set_config('tds.from_challan', 'off', true);
  RETURN true;
END $function$;

REVOKE ALL ON FUNCTION public.tds_save_challan(uuid, jsonb, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tds_remove_challan(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tds_save_challan(uuid, jsonb, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tds_remove_challan(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.tds_deductions_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tds_deductions_insert_guard() FROM PUBLIC, anon, authenticated;

COMMIT;
