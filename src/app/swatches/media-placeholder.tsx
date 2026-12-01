import styles from "./swatches.module.css";

type MediaSlot = "card" | "detail" | "film" | "poster";

export function MediaPlaceholder({ slot }: { slot: MediaSlot }) {
  return <span className={styles.mediaPlaceholder} data-skeleton={slot} aria-hidden="true" />;
}

export function CatalogPlaceholder({ status }: { status?: string }) {
  return <section className={styles.fabricIndex} data-skeleton="catalog">
    <div className={styles.indexTools}>
      {status && <p role="status">{status}</p>}
    </div>
    <ul className={`${styles.collection} ${styles.pendingCollection}`} data-designed="" aria-hidden="true">
      {Array.from({ length: 10 }, (_, index) => <li key={index}>
        <span className={styles.specimenImage}><MediaPlaceholder slot="card" /></span>
        <span className={styles.specimenInfo}><i className={styles.pendingLabel} /></span>
        <span className={styles.indicators} />
      </li>)}
    </ul>
  </section>;
}
