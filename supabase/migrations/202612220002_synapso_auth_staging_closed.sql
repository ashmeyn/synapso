-- Temporary closed launch guard. Remove explicitly only after Dashboard signup is off
-- and owner-approved test inboxes and SMTP have been verified.
begin;
set local lock_timeout = '4s';
create function synapso_sync_private.block_staged_signup() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  raise exception using errcode = '42501', message = 'synapso_auth_staging_closed';
end
$$;
revoke all on function synapso_sync_private.block_staged_signup() from public, anon, authenticated, service_role;
create trigger synapso_auth_staging_closed before insert on auth.users
for each row execute function synapso_sync_private.block_staged_signup();
commit;
