-- A view calls functions with the CALLER's rights, so the publish gate must not use station_has_feature() here
-- (it is no longer executable by the API roles). Read the switch table directly; the view owner may read it.
create or replace view public.public_station_prices as
 SELECT s.id AS station_id, s.name AS station_name, s.city, s.currency_code, p.id AS product_id, p.name AS product_name,
        cp.price, cp.effective_at AS price_updated_at, pa.status AS availability, pa.source AS availability_source,
        pa.updated_at AS availability_updated_at, s.lat, s.lng
   FROM stations s
     JOIN products p ON p.station_id = s.id AND p.is_active
     LEFT JOIN LATERAL ( SELECT pr.price, pr.effective_at FROM prices pr
                          WHERE pr.station_id = s.id AND pr.product_id = p.id AND pr.effective_at <= now()
                          ORDER BY pr.effective_at DESC LIMIT 1) cp ON true
     LEFT JOIN product_availability pa ON pa.station_id = s.id AND pa.product_id = p.id
  WHERE s.status = 'active'::station_status
    AND EXISTS (SELECT 1 FROM station_features f WHERE f.station_id = s.id AND f.feature = 'publish' AND f.enabled);
