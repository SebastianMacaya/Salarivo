import styles from './finance.module.css';

export function HabitSupport() {
  return <details className={styles.extra}>
    <summary>Orientación y autoexclusión en Argentina</summary>
    <div className={styles.stack}>
      <p>Si te preocupa el juego, podés pedir orientación para vos o para alguien cercano.</p>
      <a href="https://www.argentina.gob.ar/noticias/la-linea-141-de-la-sedronar-recibio-mas-de-23-mil-llamados-en-lo-que-va-del-2026"
        rel="noreferrer noopener" target="_blank">En todo el país · Línea 141 de Sedronar ↗</a>
      <p>Para consultar por la autoexclusión elegí la jurisdicción que autoriza la actividad.</p>
      <a href="https://loteria.gba.gob.ar/juego-compulsivo" rel="noreferrer noopener" target="_blank">Provincia de Buenos Aires · Asistencia y autoexclusión en salas ↗</a>
      <a href="https://juegosegurolegal.gob.ar/" rel="noreferrer noopener" target="_blank">Ciudad de Buenos Aires · Opción Autoexcluite ↗</a>
      <small>Son páginas oficiales externas. Salarivo no envía los datos de tu seguimiento al abrirlas.</small>
    </div>
  </details>;
}
