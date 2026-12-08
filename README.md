# Alertbot: avisos RSI diarios y semanales por Telegram

Revisa una vez por día velas **diarias y semanales** de 4 cripto (Kraken) y 25 acciones/ETFs (Twelve Data). Avisa cuando el RSI(14) marca un evento. Sirve para fijarse en un activo y analizarlo por tu cuenta; no es una señal para operar.

## Avisos

Cada aviso trae un **puntaje del 1 al 10**. Lo que más pesa es el marco (semanal más que diario), la ⭐ (divergencia alcista) y si la EMA200 sube.

| Puntaje | Señal | Cómo llega |
|---|---|---|
| 🔥 10 | ▲ semanal + EMA200 subiendo + ⭐ | Aviso destacado |
| 🔥 9 | ▲ semanal + EMA200 subiendo | Aviso destacado |
| 🔥 8 | ▲ diario + ⭐ + EMA200 subiendo | Aviso destacado |
| 🔥 7 | ▲ diario + ⭐ (o ▲ semanal + ⭐ sin dato de EMA200, cripto) | Aviso destacado |
| 🟢 6 | ▲ semanal + ⭐ con EMA200 bajando | Aviso con ⚠️ |
| 🟢 5 | ▲ semanal sin dato de EMA200 (cripto) | Aviso |
| 🟢 4 | ▲ diario + EMA200 subiendo | Aviso |
| 🟢 3 / 🔵 3 | ▲ diario con EMA200 bajando / sobreventa extrema semanal | Aviso |
| 🔵 2 / 🟢 2 | Sobreventa extrema diaria ("en observación") / ▲ semanal con EMA200 bajando (⚠️) | Aviso |
| 🟠 🔴 1 | Sale de sobrecompra (70) / sobrecompra extrema (80) | Solo en el resumen semanal |

Colores: ▲ / 🟢 = RSI cruza 30 hacia arriba · 🔵 = RSI baja de 20 · 🟠 = RSI cruza 70 hacia abajo · 🔴 = RSI supera 80 · 🔥 = puntaje 7 o más.

Prioridades tomadas de un estudio sobre 15 años de datos diarios de los 28 activos, comparando el rendimiento posterior con el habitual de cada activo:

- **▲ semanal con la EMA200 subiendo** fue lo mejor: mediana +6% en 10 semanas, 68% de aciertos.
- **▲ diario con ⭐** le sigue: +3,6% en 20 días, 68% de aciertos. Sin ⭐ no aportó nada.
- **▲ semanal con la EMA200 bajando** siguió cayendo; llega con un aviso ⚠️.
- **El ● azul solo** siguió cayendo en promedio, por eso queda "en observación".
- **Las señales bajistas** no anticiparon caídas en estos activos, por eso van solo al resumen.

Hay sesgo de supervivencia (los activos se eligieron hoy) y las muestras semanales son chicas.

- ⭐ **Divergencia**: el extremo de precio de las últimas 10 velas es más bajo (o más alto) que el pivot anterior y el RSI no lo acompaña. Solo usa velas cerradas.
- **Formato breve**: evento, prioridad si corresponde, una frase de tendencia (distancia a la EMA200 y si sube o baja), cierre con precio y link a TradingView. 📍 marca que el precio está a menos de 3% de la EMA200. Sin historial para la EMA200 (semanal cripto) usa la EMA50, así que en ese caso el ▲ semanal solo es 🔥 si trae ⭐.
- Cada cruce se avisa una sola vez.

**Resumen semanal** (lunes): avisos de la semana ordenados por puntaje, con el RSI actual. Debajo, los otros activos con RSI ≤ 35 o ≥ 65 en diario o semanal (sin repetir los de arriba), con la distancia a la EMA200 diaria. En las zonas, 🔵/🔴 marca extremo (≤20 / ≥80) y la negrita, RSI ≤30 o ≥70.

## Activos

Se configuran en [config.mjs](config.mjs).

- **Cripto**: BTCUSD, ETHUSD, SOLUSD, BNBUSD.
- **Acciones/ETFs**: NU, MELI, NFLX, MSFT, GOOGL, TSLA, NVDA, AVGO, KO, MSTR, MU, AMD, INTC, AAPL, SNDK, AMZN, META, TSM, PLTR, JPM, V, LLY, COST, SPY y QQQ.

## Horario

El GitHub Action está programado a las 10:17 ART, con respaldos a las 11:47, 14:17 y 17:17. GitHub suele demorar el cron varias horas. La primera corrida que cae entre las 09:00 y las 21:00 ART envía los avisos; las otras no hacen nada. Si GitHub larga una corrida entre las 21:00 y las 09:00, no envía nada y los avisos llegan con la próxima a la mañana. A las 10:17 ya cerraron la vela diaria cripto (00:00 UTC) y la de Nueva York del día anterior.

- **Semanal de acciones**: se revisa el sábado, después del cierre del viernes.
- **Semanal cripto y resumen**: se revisan el lunes.
- **Recuperación**: si una corrida falla, se recuperan cierres de hasta 72 h (`MAX_ALERT_DELAY_MINUTES`).
- **Prueba manual**: botón "Run workflow" en Actions; ignora el horario de silencio.

## Uso

Requiere Node.js 22 o posterior. No tiene dependencias.

```sh
npm test
npm run dry-run   # consulta precios y muestra los mensajes sin enviarlos ni guardar estado
```

Secrets de GitHub (o `.env` local, ver `.env.example`):

- `TELEGRAM_TOKEN` y `TELEGRAM_CHAT_ID`.
- `TWELVEDATA_API_KEY`: sin esta key solo se revisan cripto. El plan gratis alcanza: unas 30–50 requests por día.

## Archivos

- `config.mjs`: activos, niveles RSI y parámetros.
- `indicators.mjs`: RSI de Wilder, cruces, EMA y pivots.
- `signals.mjs`: detección de avisos, divergencia, mensajes y resumen semanal.
- `scan.mjs`: recorre los activos, deduplica, envía y guarda `state.json`.
- `data-sources.mjs`: Kraken y Twelve Data. La semana cripto se arma de lunes a domingo UTC, igual que TradingView.
- `market-calendar.mjs` y `us-sessions.json`: sesiones NYSE 2020–2030 con feriados y cierres anticipados. Se regeneran con `scripts/generate-calendar.py`.
- `tradingview/alertbot.pine`: indicador de TradingView basado en el v4 y alineado con el bot. Panel con histograma de momentum, squeeze y divergencias de momentum ("Div" en la vela en que se confirman). Sobre el precio: eventos RSI con las mismas reglas que Telegram (▲ 30, ▼ 70, ● 20/80, ★ con divergencia RSI), EMA50 y EMA200 (verde si sube, roja si baja). Tabla con RSI del marco y semanal, distancia a la EMA200, estado del momentum y la frase de tendencia. Opción "Solo eventos con ★" para marcos chicos.
- `tradingview/sqzmom-rsi-v4.pine`: el script simple original, como referencia.
