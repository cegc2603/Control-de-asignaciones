# Interfaz BBVA

Se conserva el espacio de trabajo existente: Gantt dominante, lista de asignaciones, panel de edición y vistas tabulares de cobranza y gastos. La segunda entrega `dfdef.html` incorpora visitas como puntos en el cronograma.

BentoUI se aplica a la agrupación de controles y superficies de acceso y edición sin convertir el cronograma en tarjetas. Se mantienen colores y lenguaje del sistema original. Se añade estado de guardado con texto, foco visible y movimiento reducido.

Los datos financieros llegan después de iniciar sesión. Los errores de red y conflictos permanecen visibles, con reintento y respaldo descargable. Un conflicto nunca provoca una sobrescritura automática.

La recuperación usa un aviso explícito para revisar borradores antes de guardar. El historial presenta operaciones con diferencias de campos. La comparación de conflictos permite elegir por registro y conserva por defecto la versión del servidor cuando existe un conflicto real.

Las tablas de gastos permiten desplazamiento local accesible; monto y acción permanecen visibles. La aprobación financiera usa texto junto al color, independiente del estado operativo. Venta con IVA se identifica en el encabezado; la utilidad conserva su base sin IVA.
