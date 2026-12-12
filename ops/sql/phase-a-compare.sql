\pset footer off
\echo == hospitals
select code, name, created_at::date from hospitals order by code;
\echo == fingerprint per hospital and month (same hash on both servers = same rows)
select 'patients' t, h.code, to_char(p.registered_at,'YYYY-MM') m, count(*) n, left(md5(string_agg(p.id::text, ',' order by p.id)),12) hash from patients p join hospitals h on h.id=p.hospital_id group by 1,2,3
union all
select 'visits', h.code, to_char(v.created_at,'YYYY-MM'), count(*), left(md5(string_agg(v.id::text, ',' order by v.id)),12) from visits v join hospitals h on h.id=v.hospital_id group by 1,2,3
union all
select 'receipts', h.code, to_char(r.created_at,'YYYY-MM'), count(*), left(md5(string_agg(r.id::text, ',' order by r.id)),12) from receipts r join hospitals h on h.id=r.hospital_id group by 1,2,3
union all
select 'lab_orders', h.code, to_char(l.created_at,'YYYY-MM'), count(*), left(md5(string_agg(l.id::text, ',' order by l.id)),12) from lab_orders l join hospitals h on h.id=l.hospital_id group by 1,2,3
union all
select 'users', h.code, '-', count(*), left(md5(string_agg(u.id::text, ',' order by u.id)),12) from users u join hospitals h on h.id=u.hospital_id group by 1,2,3
order by 1,2,3;
