-- Habilita edición de Dirección y OS bajo el permiso assignments.edit.
CREATE OR REPLACE FUNCTION bbva_control.field_permission(k text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select case when k in ('uda','sucursal','cr','desc','region','estatus','prov','encargado','tipo','fichero','folio','comentarios','direccion','os') then 'assignments.edit' when k in ('fAsig','fCertProg','fVisitaCert','fCert','fCot','fIni','fLim','fFin','alcancesPend','slaCert','slaExec','slaClose','slaPay') then 'deadlines.edit' when k in ('accesos','cert','caratula','actaIni','actaEnt','ppt','vobo') then 'documents.edit' when k='documentos' then 'documents.edit' when k='visitas' then 'visits.edit' when k in ('costo','venta','montoAprobado','fFact','fPago','cobro') then 'finance.edit' else null end
$function$
;
