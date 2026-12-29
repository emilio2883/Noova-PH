# Research — Noova PH (Fase 1)

**Fecha de corte**: 2026-12-28 · **Fuente primaria**: `docs/inputs/Noova-PH-Input.docx` · **Evidencia REA**: `evidence/rea/`

## 0. Resumen ejecutivo (lo que cambia el plan)

1. **Nadie en LATAM vende el «sistema operativo de la vida residencial» completo.** Los líderes resuelven administración + cobranza + comunicación (Munily, Comunidad Feliz, Kastor, Domus); los mejores en agentes resuelven el backoffice (Adminia, Neivor, Vantaca HOAi, ManageCasa Minii). Marketplace, comercio local, fidelización y alquileres integrados siguen siendo espacio en blanco.
2. **La IA que gana no es un chatbot: es un agente que ejecuta herramientas sobre el sistema de registro.** Adminia (ADA), Domus (Agente de Cobranzas que llama), Comunidad Feliz (asistente de WhatsApp que crea egresos/pagos/avisos), Neivor (Río, Maya, Coda…), Vantaca (HOAi Fleet por rol) y Vanke (28 trámites en autocierre) lo demuestran. El diferencial es el «tool-use» auditable, no la conversación.
3. **WhatsApp es el canal de adopción en LATAM; la app no es obligatoria.** Domus lo dice explícitamente («los residentes no descargan una app»), Adminia vende PWA sin descarga, y Comunidad Feliz/Adminia atienden al administrador por WhatsApp. La PWA + WhatsApp debe ser la apuesta inicial; Flutter después.
4. **El precio transparente es una brecha.** Solo Domus (US$1.20/unidad/mes), Unitify (US$1–3/unidad/mes + créditos IA) y Comunidad Feliz (desde 2 UF/mes) publican referencias. Munily, Kastor, Adminia, Neivor y Vantaca cotizan a medida con contratos anuales. Un plan self-serve claro para PH pequeñas y medianas es una cuña comercial.
5. **Stripe no opera en Panamá.** La página de disponibilidad global de Stripe no lista Panamá (verificado 2026-12-28). El requisito «Stripe» del documento de entrada debe resolverse con un PSP local (Yappy, ACH, tarjetas) o con una entidad en EE. UU. (Stripe Atlas), decisión de negocio que se lleva al grill.
6. **La ley panameña da producto, no solo restricciones.** La Ley 284 de 2022 exige reglas que se convierten en funcionalidades: recargo de mora ≤ 20 %, Fondo para Imprevistos ≥ 1 % de ingresos y cuotas anuales, asambleas presenciales/virtuales/mixtas con quórum y segunda convocatoria al 20 %, notificación a acreedores hipotecarios y convocatorias con plazos. Un «asistente legal panameño» con citas normativas es un diferenciador que ninguno de los jugadores revisados tiene.
7. **La facturación electrónica es un requisito de plataforma, no un adorno.** El SFEP de la DGI exige RUC, firma electrónica calificada y un PAC autorizado; desde 2026 el facturador gratuito tiene tope de 100 documentos/mes y B/. 36,000 de ingresos anuales. Las PH que superen el tope deben usar PAC; conviene diseñar la integración desde el modelo de datos aunque se active en Fase 2.

## 1. Metodología

- **Documento de entrada**: 12 módulos, 5 roles, app móvil, portal web, analítica y 3 fases (leído completo).
- **Investigación de mercado**: páginas públicas de producto, precios y preguntas frecuentes de 13 jugadores (LATAM, EE. UU. y China), consultadas el 2026-12-28.
- **Inspección con REA 7.2.0 (plugin REA 0.4.2)**:
  - El MCP de REA no completó el handshake al iniciar la sesión (`Failed to connect to MCP server 'rea' (command=npx): CancelledError`); se usó la **CLI de REA 7.2.0** (misma versión fijada por el plugin), tal como permite su guía de recuperación.
  - `rea capture-browser-scenario` sobre `https://munily.com/` (Chrome 159 headless, 1440×900, es-PA) → Evidence `ev_ee3c0a…` / padre `ev_01985d…` (`evidence/rea/munily-evidence.json`).
  - `rea analyze-web-bundle` sobre `https://munily.com/administracion` → 9 scripts, 0 endpoints/rutas, 0 inferencias (sitio de marketing; `evidence/rea/munily-bundle-v1.json`).
  - `rea analyze-web-bundle` sobre `https://dashboard.munily.com/#/authentication/login` → 7 scripts, 6 rutas (`""`, `404`, `lock`, `login-json`, `mts/login`, `login`), 2 candidatos a endpoint de baja confianza (`email`, `password`), 2 inferencias (`evidence/rea/munily-dashboard-bundle.json`, `view-inferences.json`).
  - **Lectura**: el dashboard de Munily es una SPA Angular con carga diferida por autenticación; el bundle público solo expone el módulo de login. La evidencia REA confirma arquitectura y rutas de acceso, pero **no** permite censar módulos internos. Todo lo demás sobre Munily proviene de su sitio y su `llms.txt` (declarado como tal).
  - Limitaciones registradas por REA: hallazgos estáticos no prueban ejecución; rutas construidas dinámicamente pueden quedar fuera; presupuesto de alias agotado en el bundle del dashboard.
- **Benchmark**: matriz de capacidades construida con lo publicado por cada proveedor; celdas sin evidencia pública se marcan `—` (no verificado), no se asumen.

## 2. Mapa competitivo

| Jugador | Origen / mercado | Propuesta | Nivel agéntico | Precio observado | Qué copiar |
|---|---|---|---|---|---|
| **Munily** | Panamá (Ciudad del Saber) / Colombia, Costa Rica, Venezuela, Aruba, EE. UU. · YC | App residente + panel admin: citofonía virtual, visitas, PQRS con IA, chat, pánico, reservas, reconocimiento facial MAIA; asistente Mario para administradores | Medio: IA en clasificación de tickets, redacción y consultas; sin ejecución amplia de herramientas | No público; cotización, contrato anual, licencia sin límite de usuarios | MAIA (acceso físico), rondas QR/NFC, foco en empresas de seguridad, `llms.txt` como canal de descubrimiento |
| **Domus AI** | Perú, México, Panamá, Ecuador | Software + 3 agentes: Asistente Personal (residentes, WhatsApp 24/7), Asistente Administrativo (staff; lectura de medidores por foto), Agente de Cobranzas (llamadas IA + WhatsApp + correo) | Alto: los agentes llenan el software; operación sin app para residentes | Free US$0; Pro US$1.20 + impuestos/unidad/mes; Max US$2.00 (superagente y agente operativo «próximamente») | «Una foto = una lectura registrada», llamadas de cobranza con transcripción y promesa de pago, pricing por unidad |
| **Adminia Manager** | Argentina (desarrollado en España) | Sistema operativo del administrador: ADA (voz + texto) ejecuta tools; lectura IA del Reglamento; liquidación en 4 pasos; conciliación bancaria IA; WhatsApp 24/7; PWA marca blanca sin app; sueldos SUTERH; API + webhooks + MCP | Muy alto: agente operando la UI real con permisos; auditoría de cada interacción | Por edificio activo, cotización; prueba 30 días; IA incluida sin costo extra | Lectura del reglamento para crear el edificio en 90 s, conciliación con reglas aprendidas, «ADA» como empleado digital con trazabilidad |
| **Comunidad Feliz** | Chile (Visma) / México, Colombia, LATAM | Suite contable y operativa: cobranza, contabilidad, remuneraciones (Previred), conserjería, conexión bancaria, comunidad, votaciones; IA en créditos | Medio-alto: asistente administrativo por WhatsApp que crea egresos/pagos/publicaciones y lee facturas; asistentes de residentes in-app | Desde 2 UF/mes (~US$80–90) + módulos; créditos IA 50/70/200 | Módulo de operaciones (tareas, visitas en terreno, mantenciones, proveedores), contabilidad profunda, créditos IA como unidad de negocio |
| **Neivor** | Colombia y México | SaaS inmobiliario + Neivor Intelligence: 8+ agentes autónomos (Maya cobranza, Río conciliación, Vera riesgo, Nova contratos, Flux pool, Iris reportería, Coda pagos, Ciro/Vexa monitoreo, Orión domiciliación, Luma avisos, Neo facturación) | Muy alto: agentes por proceso, capas «Pregunta / Actúa / Anticipa», modelos predictivos de impago | No público | Flota de agentes con nombres y dominios claros; capa predictiva; integración bancaria local profunda (SPEI/CLABE, CFDI) |
| **Unitify** | Hong Kong / LATAM, Asia, EE. UU. | HOA/condo management: plataforma + AI concierge (voz/chat), AI reports, document parsing, billing, integraciones smart building | Alto: AI concierge que crea tickets y reportes con aprobación humana; clasificador de solicitudes | Free US$0; Base US$1/unidad/mes; Pro US$3/unidad/mes + créditos IA (US$0.01/crédito, 500 incluidos en Pro) | Transparencia de precios y de consumo de IA; «human approves every decision»; AI reports desde archivos crudos |
| **Kastor** | Chile | Administración + operaciones + conserjería; cumplimiento Ley 21.442; conciliación vía Fintoc; integración SII; app copropietarios | Bajo-medio: IA en comunicados; foco en backoffice y cumplimiento | No público | Módulo de operaciones y conserjería; proporcionalidad inmobiliaria; reporte de gestión para comité |
| **Vantaca / HOAi** | EE. UU. / global | Plataforma «AI-first» para HOA; HOAi Fleet: equipo coordinado de agentes por rol (Community Onboarding, Board Packet, Financial Production) con «job descriptions» y cuentas claras | Muy alto: agentes por rol que ejecutan el backoffice; modo «self-managed» o «managed» | Enterprise, no público | Framing de «flota» por rol, Board Packet mensual, opción de servicio gestionado |
| **ManageCasa / Minii AI** | EE. UU. / global | Property management + Minii AI nativo (no add-on): responde documentos (CC&Rs, bylaws, leases), crea y asigna tareas, triage de mantenimiento con fotos, violaciones, revisión arquitectónica, OCR de facturas, voz | Muy alto: acciones dentro del core, no wrapper | No público (créditos IA por suscripción) | Aislamiento de documentos por comunidad; Minii como «experto en los documentos de la comunidad»; 3× respuestas más rápidas / 25 % menos mensajes (claim del proveedor) |
| **Unicli** | Global (Canadá) | Copiloto dentro de Outlook y Word conectado a SharePoint/OneDrive: borradores de correo 1-click, actas de reunión, cartas, avisos de infracción, investigación legal | Medio: asiste la comunicación, no opera el sistema | No público | «Minutes in minutes»; integración en las herramientas que el administrador ya usa; legislación contextual |
| **FMClaw (启盟科技)** | China | «AI 物业经理»: 18 dimensiones de gestión, 114 sub-flujos (87 en línea), 4 agentes (diseño, operación, calidad, optimización continua); el «cerebro del proyecto» percibe, resume, despacha e itera | Muy alto: workflows de producción con humano en nodos clave | No público | Descomposición de la operación en dimensiones y flujos; mejora continua como agente |
| **万科物业 Vanke — AI 双管家** | China | «AI 管家 + 真人管家»: 3,853 proyectos, 685k clientes, 1.64 M conversaciones, 84.7 % de consultas rutinarias resueltas sin humano, satisfacción 91.16 %; 28 trámites de alta frecuencia en autocierre; 1.11 M datos de conocimiento | Muy alto | No público | «Lo estandarizado a la IA, lo personalizado al humano»; 28 trámites de punta a punta; base de conocimiento propia por proyecto |
| **万物云 Onewo — 灵石 3.0** | China | «El edificio como agente inteligente»: servidor edge que conecta cámaras, HVAC, accesos, incendio; despacha personas y robots; 44 escenarios; 3,495 agentes en producción, 232 B tokens en 1S 2026; modelo de «alquiler de empleado digital» | Muy alto (hardware + agentes) | Renta de hardware/servicio (referencia: «desde ¥18,000/mes» por un empleado digital) | Visión de plataforma + IoT; métricas operativas duras (−20 % mano de obra de inspección, −19.6 % energía) |
| **绘管家 / Country Garden Services** | China | Plataforma gubernamental «IA + servicio inteligente»; CGS incubó 11 agentes (atención al propietario, RRHH, gastos, accesos) | Alto | No público | Agentes incubados por dominio; respuesta en segundos con despacho en la nube |

> Cifras de Vanke, Onewo, Comunidad Feliz, Domus, Munily y Vantaca son **declaradas por las propias empresas** en sus sitios o notas de prensa; se usan como señal de mercado, no como auditoría independiente.

## 3. Matriz de capacidades (● nativo · ◐ parcial/add-on · ○ no publicado · — sin evidencia)

| Capacidad | Munily | Domus | Adminia | C. Feliz | Neivor | Unitify | Kastor | Vantaca | ManageCasa |
|---|---|---|---|---|---|---|---|---|---|
| Núcleo administrativo (unidades, cuotas, gastos, presupuesto) | ● | ● | ● | ● | ● | ● | ● | ● | ● |
| Portal/app residente | ● | ◐ (WhatsApp) | ● PWA | ● | ● | ● | ● | ◐ | ● |
| Pagos en línea (link/QR/tarjeta) | ◐ | ◐ | ● | ● | ● | ● | ● | — | ● |
| Conciliación bancaria | ○ | ◐ | ● | ● | ● | ◐ | ● | ● | ◐ |
| Facturación electrónica | ○ | — | ● (AR) | ● (CL) | ● (CFDI) | ● | ● (SII) | ◐ | ● |
| Asistente residente WhatsApp 24/7 | ◐ | ● | ● | ◐ | ● | ● | ◐ | — | ● |
| Copiloto admin que ejecuta acciones | ◐ (Mario) | ◐ | ● (ADA) | ● (WhatsApp) | ● | ● | ◐ | ● (Fleet) | ● (Minii) |
| Cobranza autónoma (voz/llamadas) | ◐ | ● | ◐ | ◐ | ● | ◐ | ◐ | ● | ◐ |
| Lectura IA de documentos (reglamento/facturas/medidores) | ◐ | ● | ● | ● | ● | ● | ◐ | ● | ● |
| Asambleas / votaciones | ◐ | ● | ◐ | ● | ◐ | ◐ | ◐ | ● | ◐ |
| Seguridad / visitantes / QR / accesos | ● | ◐ | ◐ | ● | ◐ | ● | ● | ○ | ◐ |
| Marketplace / comercio local | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |
| Alquileres / rentas | ○ | ○ | ◐ | ○ | ● | ◐ | ○ | ○ | ◐ |
| Fidelización / puntos | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ | ○ |
| Multi-edificio / administradoras | ● | ● | ● | ● | ● | ● | ● | ● | ● |
| Marca blanca / PWA sin app | ○ | ○ | ● | ○ | ◐ | ○ | ◐ | ○ | ○ |
| Precio público | ○ | ● | ○ | ◐ | ○ | ● | ○ | ○ | ○ |

**Lectura**: el eje «núcleo administrativo + pagos + multi-edificio» está commoditizado entre los 9. La diferenciación real está en (a) ejecución agéntica confiable, (b) documentos y legal local, (c) canales sin fricción (WhatsApp/PWA), y (d) capas que nadie tiene: marketplace, comercio local, fidelización, alquileres. Noova PH debe ganar (a)+(b)+(c) antes de intentar (d).

## 4. Lo mejor de cada uno → decisión de producto

| De quién | Qué tomamos | Cómo se traduce en Noova PH |
|---|---|---|
| Munily | Acceso físico (MAIA) y rondas QR/NFC; foco en empresas de seguridad; `llms.txt` para que los LLM entiendan el producto | Módulo Guardián (Fase 2) con pases QR y rondas; publicar `/llms.txt` desde el día 1 |
| Domus AI | Agentes que llenan el software; «una foto = una lectura»; cobranza por llamada con transcripción; residente sin app | Agente Noa en WhatsApp; captura de gastos/medidores por foto; agente Cobro con llamadas y promesas de pago |
| Adminia Manager | ADA ejecuta herramientas reales con auditoría; lectura del Reglamento para crear el edificio; conciliación que aprende; PWA marca blanca | Copiloto con tool registry + aprobaciones; onboarding que lee el Reglamento de Copropiedad; conciliación asistida; PWA white-label |
| Comunidad Feliz | Módulo de operaciones (tareas, visitas, mantenciones, proveedores); contabilidad y remuneraciones; créditos IA | Backoffice de operaciones en Fase 2; costeo de IA en créditos visibles para el admin |
| Neivor | Flota de agentes con nombres y dominios; capa predictiva de impago; pagos locales profundos | Agentes con rol y KPI (Noa, Copiloto, Cobro, Conta, Legal, Guardián); score de mora; Yappy/ACH |
| Unitify | Transparencia de precio y de consumo de IA; «human approves every decision»; AI reports | Precio público por unidad/mes + bolsa de créditos IA; aprobación humana por defecto; reportes generados desde datos crudos |
| Kastor | Operaciones y conserjería; proporcionalidad inmobiliaria; reporte para comité | Coeficientes múltiples por tipo de gasto; informes de gestión para la junta |
| Vantaca HOAi | Flota de agentes por rol con «job description»; Board Packet; servicio gestionado opcional | Catálogo de agentes versionado; paquete mensual para la junta; futuro tier «concierge humano» |
| ManageCasa Minii | Aislamiento de documentos por comunidad; el agente como experto en el reglamento; voz | RAG por PH con citas y permisos; búsqueda en reglamento; entrada de voz en el copiloto |
| Unicli | Redacción de correos/actas/cartas con datos del cliente y legislación | Generador de comunicados y actas dentro del copiloto; plantillas legales panameñas |
| FMClaw | Descomposición de la operación en dimensiones y flujos; mejora continua | Catálogo de flujos por agente (p. ej. 12 flujos del administrador) con métricas y revisión mensual |
| Vanke | «Lo estandarizado a la IA, lo personalizado al humano»; 28 trámites de autocierre | Lista de «trámites que Noova resuelve sola»: consultar saldo, pagar, reservar, PQRS, constancia de paz y salvo, actualizar datos |
| Onewo 灵石 | Edificio como agente; IoT y eficiencia energética | Visión 2027: integración con cámaras/accesos/medidores; no entra al MVP |

## 5. Precios observados (referencia para el modelo)

- **Domus AI**: Free US$0 · Pro US$1.20 + impuestos/unidad/mes · Max US$2.00 (próximamente). Sin costo de implementación. Cubre todo el edificio.
- **Unitify**: Free US$0 · Base US$1/unidad/mes · Pro US$3/unidad/mes; IA por operación (1 crédito = US$0.01; 500 créditos incluidos en Pro).
- **Comunidad Feliz**: desde 2 UF/mes por comunidad (≈ US$80–90) + módulos premium (conciliación, remuneraciones) y créditos IA (50/70/200).
- **Adminia Manager**: por edificio activo, cotización; prueba gratuita de 30 días; ADA incluida.
- **Munily**: cotización a medida; contrato anual; licencia sin límite de usuarios ni unidades.
- **Kastor, Neivor, Vantaca, ManageCasa, Unicli, FMClaw**: sin precio público (venta consultiva).

**Implicación**: hay espacio para un plan self-serve transparente (p. ej. US$0.90–1.50/unidad/mes con IA incluida en una bolsa) y un plan administradora por volumen. El precio de Domus (US$1.20) y Unitify (US$1–3) es la referencia de anclaje; Comunidad Feliz ancla a las PH por comunidad (~US$85/mes).

## 6. Contexto Panamá (ley, pagos, facturación)

### 6.1 Ley 284 de 14 de febrero de 2022 (régimen de propiedad horizontal, subroga Ley 31 de 2010)

- **Cuotas de gastos comunes**: se fijan en el Reglamento de Copropiedad; en edificios por metraje de las unidades, en urbanizaciones por unidad inmobiliaria (art. 22). Se pagan mensualmente; el pago recae sobre el inmueble (art. 23).
- **Recargo por mora**: hasta **20 %** sobre la cuota dejada de pagar, después del vencimiento (art. 28). La Asamblea puede aprobar arreglos de pago e incentivos por pago adelantado con 51 % o más de los votos.
- **Fondo para Imprevistos**: mínimo **1 %** de la totalidad de los ingresos y cuotas de gastos comunes anuales recaudadas, obligatorio en el presupuesto aprobado en asamblea ordinaria (art. 47).
- **Asamblea**: máximo organismo; ordinaria obligatoria al menos una vez al año; convocatoria con 10–20 días calendario; puede ser presencial, por medio tecnológico o mixta con audio y video validable; quórum de más de la mitad de los propietarios; si no hay quórum tras una hora, puede sesionar con 20 %; segunda convocatoria con los presentes y mayoría simple (arts. 58–67). Extraordinaria: 3–5 días.
- **Administrador**: entre sus deberes, notificar mensualmente a los acreedores hipotecarios la morosidad de unidades con 4 meses de atraso y notificar a las instituciones acreedoras las unidades con 2 meses o más de atraso (arts. 28 y 69). Lo digital debe facilitar estas obligaciones, no esconderlas.
- **Constitucionalidad**: la Corte Suprema declaró que no son inconstitucionales los artículos 30, 56 (num. 1), 96 y 109 (2024), tras demandas sobre medidas contra morosos. Validar el detalle con abogado antes de implementar cobros coactivos.
- **Fuente**: Gaceta Oficial 29476-C del 14/02/2022; Legispan; Infojurídica de la Procuraduría.

### 6.2 Protección de datos

- **Ley 81 de 2019** sobre protección de datos personales (y su reglamentación). Implica base de licitud, aviso de privacidad, derechos ARCO, seguridad y gestión de encargados (PSP, WhatsApp, LLM). Noova PH debe tratar datos de residentes, propietarios, inquilinos y proveedores; el diseño debe permitir exportar y eliminar datos, y registrar consentimientos. Validar obligaciones concretas con asesoría legal panameña.

### 6.3 Pagos

- **Yappy (Banco General)**: billetera de pagos instantáneos persona a persona y comercios; Yappy Comercial permite QR único/dinámico por transacción, links de pago y múltiples colaboradores; comisión publicada de **1 % por transacción**.
- **ACH**: red interbancaria local; disponible para débitos y créditos; requiere convenio bancario y cuenta empresarial.
- **Tarjetas**: se procesan mediante PSP/adquirentes locales (p. ej. PagueloFácil, Tilopay u otros); verificar comisión, settlement y tokenización.
- **Stripe**: no lista Panamá en su disponibilidad global (verificado 2026-12-28). Alternativas: PSP local; o entidad estadounidense (Stripe Atlas) si el negocio quiere Stripe para suscripciones/cobros internacionales. No asumir Stripe en el MVP.
- **Implicación de producto**: el «Hub de Pagos» debe abstraer el PSP detrás de una interfaz (`PaymentProvider`) con adaptadores Yappy/ACH/tarjeta; los webhooks se normalizan a un evento interno idempotente.

### 6.4 Facturación electrónica (SFEP / DGI)

- Marco: Decreto Ejecutivo 766 del 29/12/2020; Sistema de Facturación Electrónica de Panamá (SFEP); factura electrónica firmada con certificado electrónico calificado, autorizada por un **PAC** (Proveedor de Autorización Calificado).
- Requisitos: RUC y DV activos, paz y salvo en e-Tax 2.0, certificado de firma electrónica calificada, declaración jurada de adopción del SFEP, contrato con PAC.
- Límites del facturador gratuito: **100 documentos/mes y B/. 36,000 de ingresos brutos anuales** (Resolución 201-6299, vigente desde 2026); por encima, PAC obligatorio.
- **PAC autorizados** (lista DGI al 07/12/2026, 18): The Factory HKA, Alanube, GuruSoft, Edicom, GoSocket, Factura Fácil, EBI, Hypernova Labs, Infile, Digifact, TopManage, Ideati, Emagic, Satcomla, WebPOS, AVD Tec, Factura Fácil, Panama PAC Solutions, entre otros. El cobro de cuotas de mantenimiento en PH está entre los casos de uso.
- **Implicación**: la factura fiscal se modela como documento separado del recibo interno, con estado y XML/PDF; se integra en Fase 2 si el piloto no está obligado a PAC.

## 7. Arquitectura de referencia (propuesta para validar en el grill)

```text
Canales            PWA residente / PWA admin / WhatsApp / (Flutter fase 2) / Webhooks PSP
                         │
Aplicación         Next.js (App Router) + TypeScript — API REST/tRPC, server actions,
                   webhooks, panel admin y portal; sesión Supabase Auth + MFA
                         │
Agentes            Orquestador de agentes (TypeScript)
                   ├─ Router de intención + política de permisos por PH/rol
                   ├─ Tool registry tipado (Zod) → casos de uso de dominio
                   ├─ RAG por comunidad (pgvector) con citas y control de acceso
                   ├─ Cola de aprobaciones humanas + audit_log append-only
                   └─ Gateway LiteLLM → Huawei Cloud MaaS (DeepSeek-V3.2 / GLM-5 / Qwen3-VL)
                         │
Dominio            Ledger (doble entrada) · Cargos · Pagos · Conciliación · Presupuesto/Fondos
                   PQRS · Reservas · Comunicados · Facturación (PAC) · Puntos (P3) · Marketplace (P3)
                         │
Integraciones      Yappy / ACH / PSP tarjetas · DGI PAC (SFEP) · WhatsApp Cloud API
                   · Resend/email · Push (Web Push) · Almacenamiento de documentos
                         │
Datos              PostgreSQL (Supabase) con RLS por community_id · Storage · pgvector
                   · Supabase Realtime solo para estados efímeros · audit_log append-only
```

**Decisiones de diseño:**

1. **Monolito modular antes que microservicios.** Un solo despliegue Next.js + Supabase; módulos por dominio y contratos internos claros. Los agentes consumen los mismos casos de uso que la UI (no SQL directo), para heredar permisos y auditoría.
2. **El libro mayor es la fuente de verdad.** Cargos, pagos, gastos, fondos y puntos se derivan de asientos; los dashboards se calculan desde allí. Esto permite conciliación y auditoría por la junta.
3. **Agentes como «empleados digitales» con job description.** Cada agente tiene: propósito, herramientas permitidas, límites (p. ej. no mover dinero sin aprobación), KPIs y bitácora. El orquestador puede negar una herramienta por política de PH.
4. **WhatsApp primero, PWA siempre.** Un único backend de conversación atiende WhatsApp y PWA; la identidad se verifica con OTP y vínculo a unidad. La PWA cubre a quien no usa WhatsApp o quiere ver detalle.
5. **Idempotencia y contratos.** Todo webhook externo se persiste crudo, se normaliza y se procesa con `idempotency_key`; los adaptadores de PSP/PAC/WhatsApp se prueban con contract tests.
6. **Seguridad de IA.** El contenido del usuario se trata como datos, nunca como instrucciones; las herramientas validan `community_id` y rol en el servidor; las salidas del modelo se validan con Zod antes de ejecutar; límites de costo por PH y por conversación.
7. **Observabilidad.** `request_id`, `community_id`, `actor_id` en logs; trazas OpenTelemetry; métricas de negocio y de costo IA; alertas de webhooks fallidos y tareas de facturación.

**Alternativas consideradas**:

- **Backend Python/FastAPI + Flutter web**: buena sinergia con el stack móvil, pero duplica esfuerzo en un producto web-first y hace más lento el portal/PWA; se descarta para Fase 1.
- **Supabase + Next.js**: elegida por velocidad, RLS, auth, storage y ecosistema; riesgo de vendor lock-in mitigado con SQL estándar y capa de repositorios.
- **Plataforma low-code / n8n para agentes**: útil para prototipos y automatizaciones internas, insuficiente para producto multi-tenant con permisos y auditoría; se puede usar para tareas internas de la fábrica, no para el runtime de clientes.

## 8. Decisiones abiertas (para la ronda de grill)

1. **ICP y piloto**: ¿administradora pequeña (5–50 PH) o PH autoadministrada? ¿Qué PH concreta es el design partner?
2. **Alcance del MVP**: ¿marketplace, reseñas y puntos entran en Fase 1 como pide el documento, o se posponen para validar primero administración + pagos + agente?
3. **Pagos**: ¿PSP local (Yappy/ACH/tarjetas) o entidad en EE. UU. con Stripe? ¿Quién asume la comisión (PH, residente o plataforma)?
4. **Stack y hosting**: ¿Next.js + Supabase + Vercel + Huawei MaaS, o se prefiere Flutter también en web / Huawei Cloud IaaS?
5. **Precio**: ¿por unidad/mes con precio público (estilo Domus/Unitify) o por comunidad/edificio con cotización?
6. **Facturación electrónica**: ¿Fase 1 o Fase 2? ¿La PH piloto está obligada a PAC?
7. **Modelo de IA**: ¿Huawei Cloud MaaS exclusivo o gateway multi-proveedor con fallback? ¿Quién paga el costo de IA y con qué límite?
8. **Legal**: ¿contratamos revisión de abogado panameño antes del piloto para mora, fondo, asambleas y datos?

## 9. Fuentes

- Documento de entrada: `docs/inputs/Noova-PH-Input.docx`.
- Munily: <https://munily.com/>, <https://munily.com/administracion>, <https://munily.com/preguntas>, <https://munily.com/llms.txt>; dashboard <https://dashboard.munily.com/#/authentication/login>; evidencia REA en `evidence/rea/`.
- Domus AI: <https://appdomus.io/>, <https://appdomus.io/ai-agents>, <https://appdomus.io/soluciones/administradoras>.
- Adminia Manager: <https://adminiamanager.com/>, <https://adminiamanager.com/ada>, <https://adminiamanager.com/precios>.
- Comunidad Feliz: <https://www.comunidadfeliz.cl/administra-condominios-y-edificios-con-comunidadfeliz>, <https://www.comunidadfeliz.cl/comunidadfeliz-funcionalidades-ia-para-administradores>, <https://www.comunidadfeliz.cl/plan-premium-comunidadfeliz>, <https://www.comunidadfeliz.cl/todo-por-2-uf>.
- Neivor: <https://neivor.com/neivor-intelligence-agentes>, <https://neivor.com/condominios>, <https://neivor.com/agente-de-cobranza>.
- Unitify: <https://unitify.com/pricing>, <https://unitify.com/united-states>.
- Kastor: <https://kastorsoftware.cl/>, <https://kastorsoftware.cl/administradores>, <https://kastorsoftware.cl/kastor-day-2026-administracion-comunidades>.
- Vantaca / HOAi: <https://www.vantaca.com/hoai>, <https://www.vantaca.com/blog/vantaca-marks-the-next-frontier-of-community-living-at-cai-annual-2026>.
- ManageCasa / Minii AI: <https://managecasa.com/minii-ai>, <https://help.managecasa.com/hc/en-us/articles/55831909330331-Getting-Started-with-Minii-AI>.
- Unicli: <https://unicli.ai/solutions>, <https://unicli.ai/unicli-for-outlook>, <https://unicli.ai/unicli-for-word>.
- FMClaw: <https://www.aipm.cn/products/fmclaw>, <https://baike.baidu.com/en/item/FMClaw/4916968>.
- Vanke 万科物业 AI 双管家: <https://www.fangchan.com/data/369/2026-05-27/7465308919460860637.html>; 万科 2026 年第三季度报告.
- Onewo 万物云 灵石 3.0: <https://www.chinatimes.net.cn/article/149627.html>, <https://www.thepaper.cn/newsDetail_forward_32187599>, 万科 2026 年半年度报告.
- Ley 284 de 2022: Gaceta Oficial 29476-C (14/02/2022), <http://gacetas.procuraduria-admon.gob.pa/29476-C_2022.pdf>; Legispan: <https://legispan.asamblea.gob.pa/norms/3940e377-da2c-47ac-ac0a-4cc1a8785adb>; Infojurídica: <https://infojuridica.procuraduria-admon.gob.pa/norma_screen?numsec=57773>.
- Yappy Comercial: <https://www.yappy.com.pa/comercial/home/>; Stripe disponibilidad global: <https://stripe.com/global> (Panamá no listada al 2026-12-28).
- DGI facturación electrónica: <https://dgi.mef.gob.pa/_7FacturaElectronica/fpreguntas>, listado PAC: <https://dgi.mef.gob.pa/FacturaElectronica/FE-ListadoPAC>.
- Benchmark de precios y alternativas: <https://www.portea.com.co/blog/alternativas-a-munily-colombia> (contexto Colombia, 30/11/2026).
