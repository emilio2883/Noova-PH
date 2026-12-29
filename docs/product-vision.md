# Noova PH — Visión de producto

> Síntesis del documento de entrada `docs/inputs/Noova-PH-Input.docx`. Es la visión completa (12 módulos, 3 fases); la Fase 1 ejecutable vive en `specs/001-noova-ph-foundation/spec.md`.

## Visión

Convertir a Noova PH en el **sistema operativo para comunidades residenciales**: una plataforma SaaS de clase empresarial, moderna, elegante y escalable para administrar propiedad horizontal (PH), edificios, urbanizaciones privadas, juntas directivas y complejos multifamiliares en Panamá y Latinoamérica. Un asistente administrador de PH 24/7 basado en IA que supere ampliamente a los competidores actuales (referencia: Munily) integrando administración, finanzas, pagos, facturación, seguridad, alquileres, marketplace, fidelización, comunicación, auditoría, reportería, comercio local, experiencia del residente y asistente legal.

**Objetivo**: ser el centro digital de la comunidad donde residentes, propietarios, administradores, proveedores y comercios interactúan en un ecosistema conectado.

**Valor para**: administradores de PH, empresas administradoras, propietarios, inquilinos, residentes, personal de seguridad, comercios locales, proveedores y juntas directivas.

## Dolor actual (según el documento de entrada)

- Costos operativos altos de administrar un PH; falta de transparencia y costos ocultos.
- Servicios de terceros que encarecen la gestión (p. ej. gestión legal).
- Rotación de personal que ejecuta tareas rutinarias y repetitivas.
- Suscripciones a aplicaciones de terceros para llevar la operación.
- Falta de innovación y de comunicación entre residentes, administradores y juntas directivas.

## Roles

| Rol | Funciones principales |
|---|---|
| **Administrador** | Residentes, propiedades, finanzas, contratos, pagos, proveedores, incidencias, noticias, marketplace, seguridad y accesos, gestión legal |
| **Propietario** | Gestionar propiedades, publicar inmuebles para alquiler, recibir pagos, consultar reportes, aprobar contratos, ver historial financiero |
| **Residente / Inquilino** | Pagar cuotas y servicios, reservar áreas comunes, votar, acceder a promociones, marketplace, reportar incidencias |
| **Personal de seguridad** | Control de accesos, registro de visitantes, monitoreo de rondas, emergencias, incidencias |
| **Comercios afiliados** | Publicar promociones y cupones, participar en puntos, recibir calificaciones |

## Los 12 módulos

1. **Administración del PH** — torres, edificios, unidades, residentes, propietarios, vehículos/estacionamientos, documentos, proveedores. Dashboard ejecutivo: morosidad, recaudación mensual, reservas, incidencias, usuarios activos, satisfacción, estados financieros.
2. **Hub de pagos (diferenciador principal)** — un solo lugar para cuotas de mantenimiento (ordinarias, extraordinarias, fondos especiales), servicios públicos (energía, agua, internet, TV, basura) y servicios privados (gimnasios, clubes, seguros, escuelas, guarderías). Métodos: tarjetas crédito/débito, ACH, wallets; integración futura con Yappy.
3. **Sistema de fidelización (visión a futuro)** — cada pago genera puntos: 1 USD = 1 punto; bonos por pago puntual y recurrente; multiplicadores por campañas. Wallet de puntos: saldo, acumulado, historial de movimientos y canjes.
4. **Facturación electrónica (integración con terceros)** — facturas fiscales automáticas, PDF descargable, historial; desglose de cuota PH, fondo de reserva, seguro, servicios e impuestos.
5. **Gestión de alquileres** — publicación de propiedades con fotos, videos, amenidades, precio y contrato; cobros automáticos con tarjeta y débito recurrente; recordatorios; recepción automática de dinero para propietarios fuera de Panamá; reportes y puntos.
6. **Marketplace comunitario** — residentes, administración, comercios y proveedores publican en plomería, electricidad, jardinería, limpieza, mascotas, clases particulares, entrenamiento personal y eventos. Reputación: 1–5 estrellas, comentarios públicos, nivel de confianza, ranking por categoría; contratar, calificar, comentar, recomendar.
7. **Promociones y cupones del comercio local** — restaurantes, farmacias, gimnasios, supermercados, clínicas, servicios automotrices; promociones, descuentos, cupones, flash sales y ofertas exclusivas.
8. **Comunidad** — feed social del PH: noticias, eventos culturales, deportivos, actividades y comunicados; comentarios, confirmación de asistencia, notificaciones push.
9. **Seguridad** — control de visitantes con QR dinámicos y validación digital; registro de proveedores; botón de pánico; alertas comunitarias; incidencias; rondas de vigilancia con GPS; programa «Vecinos Vigilantes».
10. **Reservas** — piscinas, salones, canchas, BBQ, coworking; calendario, pagos, reglas y confirmación automática.
11. **PQRS** — quejas, reclamos, solicitudes y sugerencias con SLA, asignación, notificaciones y encuesta de satisfacción.
12. **Encuestas y votaciones** — asambleas virtuales, elecciones, consultas comunitarias; quórum, resultados, votación segura e historial.

## App móvil y portal web

- **App móvil (iOS/Android)**: inicio, pagos, marketplace, comunidad, más; login biométrico, escáner QR, wallet de puntos, push y dark mode.
- **Portal web administrativo**: dashboard, finanzas, pagos, facturación, marketplace, alquileres, seguridad, analítica, usuarios y configuración.

## Analítica y KPIs

Morosidad · recaudación · pagos realizados · uso del marketplace · uso de promociones · puntos otorgados · puntos redimidos · ingresos por alquileres · incidentes reportados · satisfacción.

## MVP por fases (según el documento de entrada)

| Fase | Alcance |
|---|---|
| **Fase 1** | Registro/login · dashboard residente · dashboard administrador · pago de cuotas (Stripe) · sistema de puntos · facturación · marketplace · reseñas y calificaciones · noticias · reservas · reportes básicos |
| **Fase 2** | Alquileres · promociones · cupones · QR de visitantes · seguridad · botón de pánico |
| **Fase 3** | Encuestas · votaciones · IA para atención al residente · automatización avanzada · integración bancaria · integración con comercios afiliados |

> **Nota de la spec 001**: el requisito «Stripe» se reconsidera porque Stripe no opera en Panamá (ver `research.md` §6.3); marketplace, reseñas y puntos se especifican como P3 y se recomienda posponerlos hasta validar el núcleo administración + pagos + copiloto.

## Panorama de IA en PH (del documento de entrada)

| Solución | País / cobertura | Agentes de IA destacados |
|---|---|---|
| Adminia Manager | Argentina, multipaís | ADA: asistente por voz y texto que carga gastos, consulta deudas y genera links de pago; agente de WhatsApp 24/7 que atiende propietarios, valida identidad, registra reclamos y reserva amenities |
| Domus AI | Perú, proyección regional | «Trabajadores digitales» que operan por WhatsApp y llamadas, sin app |
| Comunidad Feliz | Chile (Visma), LATAM | Asistentes de IA para administradores y residentes; app móvil y control de acceso con reconocimiento facial |
| Neivor | Colombia y México | Previsión de morosidad, priorización de cobranza, agentes de pago autónomos; pilotos con Mastercard y Getnet |
| Unitify | Hong Kong / LATAM | IA para trabajo rutinario: facturación, cobros, comunicación y solicitudes en un solo sistema |
| Kastor | Chile | Plataforma financiera con automatización e IA junto a su equipo de operaciones |
| Vantaca (HOAi) | EE. UU. / global | Plataforma AI-first; HOAi Fleet: equipo coordinado de agentes por rol (facturas, cobranza, comunicación) |
| ManageCasa (Minii AI) | EE. UU. / global | IA agéntica nativa que asigna tareas, analiza archivos, notifica y gestiona workflows |
| Unicli | Global | IA generativa en Outlook/Word: correos, actas, asesoría normativa contextualizada |
| FMClaw (启盟科技) | China | 18 dimensiones, 114 tareas, 4 agentes (diseño, operación, calidad, optimización) |
| 万科物业 Vanke | China | «AI + humano», 84.7 % de consultas rutinarias resueltas, 28 trámites de alta frecuencia autónomos |
| 万物云 Onewo | China | 灵石 3.0: el edificio como agente inteligente; hardware, software y robots; «alquiler de empleados digitales» |
| 碧桂园服务 | China | 11 agentes incubados (atención al propietario, RRHH, gastos, accesos) |
| 绘管家 | China (Hainan) | Plataforma gubernamental «IA + servicio inteligente» con respuesta en segundos y despacho en la nube |

## Objetivo final

La plataforma líder de Latinoamérica para comunidades residenciales, combinando administración de PH, gestión legal y financiera, fintech y pagos digitales, fidelización, marketplace de servicios, gestión de alquileres, seguridad comunitaria, comercio local y comunicación — con IA y agentes que trabajan de verdad, dentro de una sola plataforma elegante, moderna, escalable y preparada para crecer desde Panamá hacia toda Latinoamérica.
