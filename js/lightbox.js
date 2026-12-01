const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

export function initLightbox() {
  const dialog = document.getElementById("image-lightbox");
  if (!dialog) return;

  // Captions stay the single source of truth for the viewer text.
  const items = [...document.querySelectorAll(".gallery-item")].map((item, index) => {
    const button = item.querySelector(".gallery-open");
    const image = button?.querySelector("img");
    const caption = item.querySelector(".gallery-caption");
    if (!button || !image || !caption) return null;

    const paragraphs = [...caption.querySelectorAll("p")].map((p) => p.textContent.trim());
    return {
      index,
      button,
      src: image.dataset.full || image.getAttribute("src"),
      alt: image.getAttribute("alt") || "",
      title: caption.querySelector("h3")?.textContent.trim() || `Image ${index + 1}`,
      generated: paragraphs.find((text) => text.startsWith("Generated with:")) || "",
      prompt: caption.querySelector(".prompt")?.textContent.trim() || "",
    };
  }).filter(Boolean);

  if (!items.length) return;

  const topbar = dialog.querySelector(".lightbox-topbar");
  const stage = dialog.querySelector(".lightbox-stage");
  const imageEl = dialog.querySelector(".lightbox-image");
  const counterEl = dialog.querySelector(".lightbox-counter");
  const titleEl = dialog.querySelector(".lightbox-title");
  const generatedEl = dialog.querySelector(".lightbox-generated");
  const promptEl = dialog.querySelector(".lightbox-prompt-text");
  const promptWrap = dialog.querySelector(".lightbox-prompt");
  const captionEl = dialog.querySelector(".lightbox-caption");
  const liveEl = dialog.querySelector(".lightbox-live");
  const moreBtn = dialog.querySelector(".lightbox-more");
  const prevBtn = dialog.querySelector(".lightbox-prev");
  const nextBtn = dialog.querySelector(".lightbox-next");
  const closeBtn = dialog.querySelector(".lightbox-close");

  if (!topbar || !stage || !imageEl || !counterEl || !titleEl || !generatedEl || !promptEl || !captionEl || !liveEl || !prevBtn || !nextBtn || !closeBtn) return;

  let current = 0;
  let opener = null;
  let swapTimer = 0;
  let closeTimer = 0;
  let touchX = null;
  let touchY = null;
  let previousOverflow = null;
  let pageLocked = false;

  const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wrap = (index) => (index + items.length) % items.length;

  // Neighbouring images are cached before the user asks for them.
  function preload(index) {
    [1, -1].forEach((offset) => {
      const neighbour = new Image();
      neighbour.src = items[wrap(index + offset)].src;
    });
  }

  function resetPromptToggle() {
    if (!moreBtn || !promptWrap || !captionEl) return;
    promptWrap.classList.remove("is-expanded");
    captionEl.classList.remove("is-expanded");
    captionEl.scrollTop = 0;
    moreBtn.setAttribute("aria-expanded", "false");
    moreBtn.textContent = "Show more";
  }

  function show(index, { animate = true } = {}) {
    current = wrap(index);
    const item = items[current];
    const counter = `${current + 1} / ${items.length}`;
    const assign = () => { imageEl.src = item.src; };

    clearTimeout(swapTimer);
    counterEl.textContent = counter;
    titleEl.textContent = item.title;
    generatedEl.textContent = item.generated;
    promptEl.textContent = item.prompt;
    imageEl.alt = item.alt;
    liveEl.textContent = `${counter}. ${item.title}`;
    resetPromptToggle();

    if (!animate || prefersReducedMotion()) {
      imageEl.classList.remove("is-swapping");
      assign();
    } else {
      imageEl.classList.add("is-swapping");
      swapTimer = setTimeout(() => {
        assign();
        imageEl.classList.remove("is-swapping");
      }, 120);
    }
    preload(current);
  }

  // Overflow is locked on both elements because mobile browsers scroll the root independently.
  function lockPage(locked) {
    if (locked) {
      if (pageLocked) return;
      previousOverflow = {
        html: document.documentElement.style.overflow,
        body: document.body.style.overflow,
      };
      document.documentElement.style.overflow = "hidden";
      document.body.style.overflow = "hidden";
      pageLocked = true;
    } else {
      if (!pageLocked) return;
      document.documentElement.style.overflow = previousOverflow.html;
      document.body.style.overflow = previousOverflow.body;
      previousOverflow = null;
      pageLocked = false;
    }
  }

  function open(index, trigger) {
    if (dialog.open) return;
    opener = trigger;
    show(index, { animate: false });
    lockPage(true);
    dialog.showModal();
    closeBtn.focus();
  }

  function requestClose() {
    if (!dialog.open || dialog.classList.contains("is-closing")) return;
    clearTimeout(swapTimer);
    imageEl.classList.remove("is-swapping");
    if (prefersReducedMotion()) {
      dialog.close();
      return;
    }
    dialog.classList.add("is-closing");
    closeTimer = setTimeout(() => {
      dialog.classList.remove("is-closing");
      dialog.close();
    }, 150);
  }

  // The native modal handles most containment; this keeps Tab predictable across browsers.
  function trapFocus(event) {
    const focusables = [...dialog.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  items.forEach((item) => {
    item.button.addEventListener("click", () => open(item.index, item.button));
  });

  prevBtn.addEventListener("click", () => show(current - 1));
  nextBtn.addEventListener("click", () => show(current + 1));
  closeBtn.addEventListener("click", requestClose);

  moreBtn?.addEventListener("click", () => {
    const expanded = promptWrap.classList.toggle("is-expanded");
    captionEl.classList.toggle("is-expanded", expanded);
    if (!expanded) captionEl.scrollTop = 0;
    moreBtn.setAttribute("aria-expanded", String(expanded));
    moreBtn.textContent = expanded ? "Show less" : "Show more";
  });

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog || event.target === topbar || event.target === stage || event.target === captionEl) requestClose();
  });

  dialog.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      show(current + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      show(current - 1);
    } else if (event.key === "Tab") {
      trapFocus(event);
    }
  });

  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    requestClose();
  });

  dialog.addEventListener("close", () => {
    clearTimeout(swapTimer);
    clearTimeout(closeTimer);
    dialog.classList.remove("is-closing");
    imageEl.classList.remove("is-swapping");
    if (!dialog.open) lockPage(false);
    if (opener?.isConnected) opener.focus();
    opener = null;
  });

  stage.addEventListener("touchstart", (event) => {
    if (event.touches.length !== 1) return;
    touchX = event.touches[0].clientX;
    touchY = event.touches[0].clientY;
  }, { passive: true });

  stage.addEventListener("touchend", (event) => {
    if (touchX === null || !event.changedTouches.length) return;
    const dx = event.changedTouches[0].clientX - touchX;
    const dy = event.changedTouches[0].clientY - touchY;
    touchX = null;
    touchY = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      show(current + (dx < 0 ? 1 : -1));
    }
  }, { passive: true });
}
