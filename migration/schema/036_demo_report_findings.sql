-- 036: demo report content. Gives every DEMO service visit a diagnosis, work performed, recommendations and one
-- photo, so the Service Report page and the phone have something real-looking to show. Only touches is_demo visits,
-- never overwrites text that is already there, and is safe to run again.

update public.service_visits v set
  diagnosis       = coalesce(nullif(v.diagnosis, ''), 'Unit not cooling properly. Indoor coil and filter heavily clogged with dust; refrigerant pressure slightly low.'),
  work_performed  = case when v.work_performed is null or jsonb_array_length(v.work_performed) = 0
                      then '["Cleaned indoor filter and coil","Washed outdoor condenser","Checked refrigerant pressure and topped up","Tested thermostat, fan and compressor operation"]'::jsonb
                      else v.work_performed end,
  recommendations = case when v.recommendations is null or jsonb_array_length(v.recommendations) = 0
                      then '["Clean filters every 3 months","Replace run capacitor at the next visit","Schedule a full preventive maintenance in 6 months"]'::jsonb
                      else v.recommendations end,
  work_done       = coalesce(nullif(v.work_done, ''), 'Cleaned indoor filter and coil; washed condenser; checked and topped up refrigerant; tested operation')
where v.is_demo is true;

-- One illustrative picture per demo visit (an SVG drawing, stored the same way phone photos are: as a data URL).
insert into public.service_report_photos (visit_id, image)
select v.id,
       'data:image/svg+xml;base64,' || replace(encode(convert_to(
'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">'
'<rect width="800" height="600" fill="#e8eef5"/><rect y="430" width="800" height="170" fill="#cbd5e1"/>'
'<rect x="140" y="120" width="520" height="170" rx="26" fill="#fff" stroke="#94a3b8" stroke-width="6"/>'
'<rect x="170" y="235" width="460" height="28" rx="12" fill="#cbd5e1"/>'
'<circle cx="590" cy="170" r="9" fill="#22c55e"/><rect x="180" y="160" width="140" height="14" rx="7" fill="#e2e8f0"/>'
'<path d="M210 300q40 70 0 130M400 300q40 70 0 130M590 300q40 70 0 130" fill="none" stroke="#38bdf8" stroke-width="8" stroke-linecap="round"/>'
'<text x="400" y="500" font-family="Arial" font-size="30" font-weight="700" text-anchor="middle" fill="#0f172a">Indoor unit after cleaning</text>'
'<text x="400" y="540" font-family="Arial" font-size="20" text-anchor="middle" fill="#475569">Demo photo</text></svg>',
'UTF8'), 'base64'), E'\n', '')
from public.service_visits v
where v.is_demo is true
  and not exists (select 1 from public.service_report_photos p where p.visit_id = v.id);
