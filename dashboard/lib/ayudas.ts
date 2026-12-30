// Textos del iconito «?» de cada tarjeta y gráfico: un solo párrafo que dice de qué trata. {turno} se cambia por la hora de inicio.
export const AYUDAS = {
  // Línea en vivo
  oee: "De todo lo que la máquina podía producir, qué parte salió como producto bueno. Junta disponibilidad, rendimiento y calidad.",
  disponibilidad: "Qué parte del tiempo planificado estuvo trabajando la máquina.",
  rendimiento: "Qué tan rápido trabajó, comparado con su máxima velocidad. No cuenta las paradas.",
  calidad: "De todo lo producido, qué parte salió bien.",
  cumplimiento: "Cuánto se produjo frente a lo que pedía el plan hasta este momento.",
  produccionTurno: "Toneladas producidas desde que empezó el turno ({turno}), frente a las del plan. El turno empieza al iniciar Optix o al pulsar Reiniciar KPIs.",
  ritmo: "Cuántos kilos salieron en cada minuto, buenos y malos.",
  oeeMinuto: "El OEE de cada minuto por separado. A diferencia del ritmo de producción, también cuenta la calidad.",
  sensores: "Lo que miden los sensores de la máquina ahora y en el último minuto.",
  perdidas: "Kilos que se dejaron de producir o salieron mal en este turno, según el motivo.",
  fallas: "Las últimas fallas que registró Optix, con su hora y duración.",
  // Resumen semanal
  terminado: "Toneladas que salieron bien en la semana, sumando las 3 líneas.",
  ritmoSemana: "Toneladas por hora (t/h) que produce una línea mientras trabaja. Es su velocidad.",
  pctTerminado: "De todo lo producido, qué parte salió bien a la primera.",
  pctReproceso: "Qué parte salió mal, pero se puede volver a procesar.",
  pctMerma: "Qué parte del producto se perdió.",
  linea: "Resumen de esta línea en la semana seleccionada.",
  produccionSemana: "Línea de arriba: velocidad en toneladas por hora. Barras: toneladas que salieron bien. Cada número de abajo es una semana del año.",
  uso: "Cuánto se produjo frente a lo máximo que la línea podría hacer en la semana.",
  muerto: "Qué parte del tiempo planificado estuvo parada la línea, y por qué tipo de causa.",
  hoy: "Lo que Optix registró hoy, junto a la semana seleccionada.",
  causas: "Los motivos que más horas de parada causaron en la semana, de mayor a menor.",
} satisfies Record<string, string>;
export type ClaveAyuda = keyof typeof AYUDAS;
