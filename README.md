# Alertbot: avisos RSI diarios y semanales por Telegram

Revisa una vez por día velas **diarias y semanales** de 4 cripto (Kraken) y 25 acciones/ETFs (Twelve Data). Avisa cuando el RSI(14) cruza un nivel o cuando aparece una divergencia (RSI o momentum). Sirve para fijarse en un activo y analizarlo por tu cuenta; no es una señal para operar.

## Avisos

Cada aviso trae un **puntaje del 1 al 10**. Lo que más pesa es la ⭐ (divergencia alcista) en un ▲ diario.

| Puntaje | Señal | Cómo llega |
|---|---|---|
| 🔥 8 | ▲ diario + ⭐ | Aviso destacado |
| 🟢 6 | ▲ diario de una acción, sin ⭐, con una divergencia alcista suelta en las 15 velas previas | Aviso |
| 🟢 5 | ▲ semanal + ⭐ | Aviso |
| 🟢 4 | ▲ semanal / ▲ diario + EMA200 subiendo | Aviso |
| 🟢 3 / 🔵 3 | ▲ diario / sobreventa extrema semanal | Aviso |
| ⭐ 3 / 〽️ 3 | Divergencia alcista suelta, sin cruce: RSI (⭐) o momentum (〽️) | Aviso |
| 🔵 2 | Sobreventa extrema diaria ("en observación") | Aviso |
| 🟠 🔴 ⭐ 〽️ 1 | Sale de sobrecompra (70) / sobrecompra extrema (80) / divergencias bajistas | Solo en el resumen semanal |

Ninguna señal llega hoy a 9 o 10: no hay una con evidencia suficiente.

Colores: ▲ / 🟢 = RSI cruza 30 hacia arriba · 🔵 = RSI baja de 20 · 🟠 = RSI cruza 70 hacia abajo · 🔴 = RSI supera 80 · 🔥 = puntaje 7 o más.

Puntajes tomados de un estudio sobre 15 años de datos diarios de los 29 activos (revisado el 21/12/2026). "Ventaja" es la mediana del rendimiento posterior menos el promedio habitual de cada activo:

- **▲ diario con ⭐**: ventaja de +3,5% en 20 días; 64% le ganó al promedio (84 casos). Se repite en las dos mitades del período, en acciones y en cripto. Que la EMA200 suba no lo mejoró.
- **▲ diario después de una divergencia suelta**: +3,0% y 59% (66 casos). Se sostiene en acciones; en cripto son solo 8 casos y dieron negativo, así que ahí el aviso la menciona pero no suma puntaje.
- **▲ diario solo**: −0,9% y 45% (623 casos). No aporta por sí mismo.
- **▲ semanal**: +0,4% y 52% en 10 semanas (52 casos). Con la EMA200 subiendo, +0,6% (34 casos); bajando, −2,7% (18 casos). Una versión anterior le daba 9 y 10, pero el resultado no se repitió. Con ⭐ hay solo 3 casos.
- **El ● azul solo** siguió cayendo en promedio, por eso queda "en observación".
- **Las señales bajistas** no anticiparon caídas en estos activos, por eso van solo al resumen.
- **Las divergencias sueltas** (sin cruce de nivel), de RSI o de momentum, no anticiparon nada: mediana cercana a 0 y ~50% de aciertos. WaveTrend dio apenas mejor que el Squeeze Momentum (en diario de acciones +1% en 20 días, 54%), y en cripto diario fue negativa. Se avisan igual como recordatorio para mirar el gráfico, con puntaje 3. La divergencia sumó cuando acompaña a un ▲ (la ⭐ dentro del aviso) o cuando el ▲ llega poco después.
- **Los puntos grandes de WaveTrend** tampoco aportaron y son muchos (~140 por año en diario), por eso no se avisan.

Hay sesgo de supervivencia (los activos se eligieron hoy) y las muestras semanales son chicas.

- ⭐ **Divergencia en un cruce**: el extremo de precio de las últimas 10 velas es más bajo (o más alto) que el pivot anterior y el RSI no lo acompaña. Solo usa velas cerradas.
- ⭐ / 〽️ **Divergencia suelta**: entre dos mínimos (o máximos) consecutivos confirmados, a 5–60 velas de distancia. RSI: pivots del precio. Momentum: pivots de la ola WaveTrend (wt2), solo entre valles negativos (o picos positivos), igual que el "Bull"/"Bear" del panel del Oráculo v12 en modo "Original v9". Se conoce 5 velas después del extremo, que es cuando llega el aviso. Si ya llegó como ⭐ en un cruce, no se repite.
- **Formato breve**: evento, prioridad si corresponde, una frase de tendencia (distancia a la EMA200 y si sube o baja), cierre con precio y link a TradingView. 📍 marca que el precio está a menos de 3% de la EMA200. Sin historial para la EMA200 (semanal cripto) usa la EMA50.
- **Agrupados**: los 🔥 llegan solos. El resto de una misma corrida llega en un único mensaje, ordenado por puntaje, con dos líneas por activo y el símbolo como link al gráfico. Si hay uno solo, llega con el formato completo.
- Cada cruce se avisa una sola vez.

**Resumen semanal** (lunes): avisos registrados desde el resumen anterior, ordenados por puntaje, con el RSI actual. Debajo, los otros activos con RSI ≤ 35 o ≥ 65 en diario o semanal (sin repetir los de arriba), con la distancia a la EMA200 diaria. En las zonas, 🔵/🔴 marca extremo (≤20 / ≥80) y la negrita, RSI ≤30 o ≥70.

## Activos

Se configuran en [config.mjs](config.mjs).

- **Cripto**: BTCUSD, ETHUSD, SOLUSD, BNBUSD.
- **Acciones/ETFs**: NU, MELI, NFLX, MSFT, GOOGL, TSLA, NVDA, AVGO, KO, MSTR, MU, AMD, INTC, AAPL, SNDK, AMZN, META, TSM, PLTR, JPM, V, LLY, COST, SPY y QQQ.

## Horario

El GitHub Action está programado a las 10:17 ART, con respaldos a las 11:47, 14:17 y 17:17. GitHub suele demorar el cron varias horas. La primera corrida envía los avisos; las otras no hacen nada. Si GitHub larga la corrida entre las 21:00 y las 09:00 ART, los mensajes llegan en silencio (sin sonido ni notificación) y los ves a la mañana. A las 10:17 ya cerraron la vela diaria cripto (00:00 UTC) y la de Nueva York del día anterior.

- **Semanal de acciones**: se revisa el sábado, después del cierre del viernes.
- **Semanal cripto y resumen**: se revisan el lunes.
- **Recuperación**: si una corrida falla, se recuperan cierres de hasta 7 días (`MAX_ALERT_DELAY_MINUTES`).
- **Prueba manual**: botón "Run workflow" en Actions.

## Uso

Requiere Node.js 22 o posterior. No tiene dependencias.

```sh
npm test
npm run dry-run   # consulta precios y muestra los mensajes sin enviarlos ni guardar estado
```

Secrets de GitHub (o `.env` local, ver `.env.example`):

- `TELEGRAM_TOKEN` y `TELEGRAM_CHAT_ID`.
- `TWELVEDATA_API_KEY`: sin esta key solo se revisan cripto. El plan gratis alcanza: unas 30–50 requests por día.
- `HEALTHCHECK_URL` (opcional): URL de ping de [Healthchecks.io](https://healthchecks.io). Cada corrida que termina bien la visita; si pasa más tiempo del configurado sin visitas, Healthchecks te avisa. Sugerido: período de 1 día y gracia de 12 horas, por las demoras de GitHub.

## Archivos

- `config.mjs`: activos, niveles RSI y parámetros.
- `indicators.mjs`: RSI de Wilder, cruces, EMA y pivots.
- `signals.mjs`: detección de avisos, divergencia, mensajes y resumen semanal.
- `scan.mjs`: recorre los activos, deduplica, envía y guarda `state.json`.
- `data-sources.mjs`: Kraken y Twelve Data. La semana cripto se arma de lunes a domingo UTC, igual que TradingView.
- `market-calendar.mjs` y `us-sessions.json`: sesiones NYSE 2020–2030 con feriados y cierres anticipados. Se regeneran con `scripts/generate-calendar.py`.
- `tradingview/alertbot.pine`: indicador de TradingView con **las mismas reglas que el bot**, para que lo que llega por Telegram se vea igual en el gráfico. Sobre el precio: eventos RSI (▲ 30, ▼ 70, ● 20/80, ★ cuando el cruce trae divergencia), divergencias RSI sueltas ("⭐ Div", con línea entre los dos extremos), EMA50 y EMA200 (verde si sube, roja si baja). Panel: WaveTrend como el Oráculo (olas, niveles ±60) con las divergencias de momentum 〽️. Tabla con RSI del marco y semanal, distancia a la EMA200, estado de WaveTrend y la frase de tendencia. No tiene BUY/SELL, stops ni confluencias: es para revisar, no para operar.
- `tradingview/sqzmom-rsi-v4.pine`: el script simple original, como referencia.
