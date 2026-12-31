(() => {
  "use strict";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const text = (value, fallback = "") => typeof value === "string" && value.trim() ? value.trim() : fallback;
  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const safeURL = value => {
    const raw = text(value);
    if (!raw) return "";
    try {
      const url = new URL(raw, location.href);
      return ["https:","http:"].includes(url.protocol) ? url.href : "";
    } catch { return ""; }
  };
  const slugify = value => {
    const raw = text(value, "project").toLowerCase().trim();
    return raw.normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "project";
  };
  const projectSlug = item => text(item.slug) || slugify(item.title);
  const categoryName = item => text(item.category, "أخرى");
  const projectImage = item => safeURL(item.image || item.cover);
  const page = document.body.dataset.page || "home";

  function observeReveals() {
    const nodes = $$(".reveal:not(.is-visible)");
    if (!("IntersectionObserver" in window)) { nodes.forEach(node => node.classList.add("is-visible")); return; }
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) { entry.target.classList.add("is-visible"); observer.unobserve(entry.target); }
    }), { threshold: .12 });
    nodes.forEach(node => observer.observe(node));
  }

  function setupNavigation() {
    const toggle = $(".menu-toggle");
    const nav = $("#primaryNav");
    if (toggle && nav) {
      toggle.addEventListener("click", () => {
        const open = toggle.getAttribute("aria-expanded") !== "true";
        toggle.setAttribute("aria-expanded", String(open));
        toggle.setAttribute("aria-label", open ? "إغلاق القائمة" : "فتح القائمة");
        nav.classList.toggle("is-open", open);
      });
      $$("a", nav).forEach(link => link.addEventListener("click", () => {
        nav.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
      }));
    }
    const active = page === "project" ? "works" : page;
    const navLink = $('[data-nav="' + active + '"]');
    if (navLink) navLink.setAttribute("aria-current", "page");
    $("#currentYear") && ($("#currentYear").textContent = String(new Date().getFullYear()));
  }

  async function fetchJSON(path, fallback) {
    try {
      const response = await fetch(path, { cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      return await response.json();
    } catch (error) {
      console.warn("Could not load " + path, error);
      return fallback;
    }
  }

  function applyProfile(profile) {
    const name = text(profile.name, "Jad Ali Agha");
    const role = text(profile.role, "Visual Designer");
    document.title = page === "project" ? document.title : name + " — " + role;
    const mappings = {
      "#profileName": name,
      "#profileBio": text(profile.bio),
      "#heroIntro": text(profile.intro, text(profile.bio)),
      "#aboutBio": text(profile.bio)
    };
    Object.entries(mappings).forEach(([selector, value]) => {
      const node = $(selector);
      if (node && value) node.textContent = value;
    });
    const heroHeadline = $("#heroHeadline");
    if (heroHeadline && text(profile.headline)) {
      const lines = text(profile.headline).split("|");
      heroHeadline.replaceChildren();
      heroHeadline.append(document.createTextNode(lines[0]));
      if (lines[1]) {
        heroHeadline.append(document.createElement("br"));
        const emphasis = document.createElement("em");
        emphasis.textContent = lines[1].trim();
        heroHeadline.append(emphasis);
      }
    }
    const email = text(profile.email);
    $$("[data-contact-email]").forEach(node => {
      if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        node.href = "mailto:" + email;
        node.textContent = email;
      }
    });
    const socials = [
      {label:"Instagram", key:"instagram"},
      {label:"Behance", key:"behance"},
      {label:"LinkedIn", key:"linkedin"}
    ].filter(item => safeURL(profile[item.key]));
    const footerSocials = $("#footerSocials");
    if (footerSocials && socials.length) footerSocials.innerHTML = socials.map(item =>
      '<a href="' + escapeHTML(safeURL(profile[item.key])) + '" target="_blank" rel="noopener noreferrer">' + item.label + ' ↗</a>'
    ).join("");
    const contactList = $("#contactMethods");
    if (contactList) {
      const entries = [];
      if (email) entries.push('<a class="contact-method" href="mailto:' + escapeHTML(email) + '"><div><small>EMAIL</small><b>' + escapeHTML(email) + '</b></div><span>↗</span></a>');
      socials.forEach(item => entries.push('<a class="contact-method" href="' + escapeHTML(safeURL(profile[item.key])) + '" target="_blank" rel="noopener noreferrer"><div><small>' + item.label.toUpperCase() + '</small><b>زيارة الحساب</b></div><span>↗</span></a>'));
      contactList.innerHTML = entries.length ? entries.join("") : '<p>أضف وسائل التواصل من لوحة الإدارة.</p>';
    }
    const aboutLong = $("#aboutLongCopy");
    if (aboutLong && text(profile.bio)) aboutLong.textContent = profile.bio;
  }

  function cardMarkup(item, index) {
    const title = text(item.title, "مشروع تصميم");
    const category = categoryName(item);
    const image = projectImage(item);
    const slug = encodeURIComponent(projectSlug(item));
    const alt = text(item.image_alt, title);
    const visual = image
      ? '<img src="' + escapeHTML(image) + '" alt="' + escapeHTML(alt) + '" loading="lazy">'
      : '<div class="project-placeholder" aria-hidden="true"><span>' + String(index + 1).padStart(2, "0") + '</span></div>';
    return '<article class="project-card reveal" data-category="' + escapeHTML(category) + '">' +
      '<a class="project-link" href="project.html?slug=' + slug + '">' +
      '<div class="project-visual">' + visual + '<span class="project-open" aria-hidden="true">↗</span></div>' +
      '<div class="project-meta"><div><h3>' + escapeHTML(title) + '</h3><p>' + escapeHTML(text(item.description)) + '</p></div><span class="project-category">' + escapeHTML(category) + '</span></div>' +
      '</a></article>';
  }

  function bindFilters(items, filterRoot, gridRoot, countRoot) {
    if (!filterRoot || !gridRoot) return;
    const categories = [...new Set(items.map(categoryName))];
    filterRoot.innerHTML = '<button class="filter-chip is-active" data-filter="all">الكل</button>' +
      categories.map(category => '<button class="filter-chip" data-filter="' + escapeHTML(category) + '">' + escapeHTML(category) + '</button>').join("");
    filterRoot.addEventListener("click", event => {
      const button = event.target.closest("[data-filter]");
      if (!button) return;
      $$(".filter-chip", filterRoot).forEach(node => node.classList.toggle("is-active", node === button));
      const filter = button.dataset.filter;
      let visible = 0;
      $$(".project-card", gridRoot).forEach(card => {
        const show = filter === "all" || card.dataset.category === filter;
        card.hidden = !show;
        if (show) visible++;
      });
      if (countRoot) countRoot.textContent = String(visible).padStart(2, "0") + " PROJECTS";
    });
  }

  function renderProjects(items, grid, limit, filterRoot, countRoot, featuredOnly) {
    if (!grid) return;
    const valid = Array.isArray(items) ? items.filter(item => item && text(item.title)) : [];
    const chosen = (featuredOnly && valid.some(item => item.featured === true) ? valid.filter(item => item.featured === true) : valid)
      .sort((a,b) => Number(a.order || 999) - Number(b.order || 999));
    const shown = Number.isInteger(limit) ? chosen.slice(0, limit) : chosen;
    if (!shown.length) {
      grid.innerHTML = '<div class="empty-project"><b>مساحة أعمالك تبدأ من هنا.</b>ستظهر هنا المشاريع التي تضيفها عبر لوحة الإدارة.<br><a href="admin-v2/">إضافة أول مشروع ↗</a></div>';
      if (countRoot) countRoot.textContent = "00 PROJECTS";
      return;
    }
    grid.innerHTML = shown.map(cardMarkup).join("");
    if (filterRoot) bindFilters(shown, filterRoot, grid, countRoot);
    if (countRoot) countRoot.textContent = String(shown.length).padStart(2, "0") + " PROJECTS";
    observeReveals();
  }

  function renderServices(data) {
    const grid = $("#serviceGrid");
    if (!grid || !Array.isArray(data.services) || !data.services.length) return;
    grid.innerHTML = data.services.map((service, index) =>
      '<article class="service-card"><span>' + String(index + 1).padStart(2, "0") + '</span><h3>' + escapeHTML(text(service.title)) + '</h3><p>' + escapeHTML(text(service.description)) + '</p></article>'
    ).join("");
  }

  async function renderProject(items) {
    const root = $("#projectDetail");
    if (!root) return;
    const wanted = new URLSearchParams(location.search).get("slug") || "";
    const item = items.find(work => projectSlug(work) === wanted);
    if (!item) {
      root.innerHTML = '<div class="not-found"><p class="eyebrow">PROJECT NOT FOUND</p><h2>لم نعثر على هذا المشروع.</h2><a class="text-link" href="works.html">العودة إلى الأعمال ↗</a></div>';
      return;
    }
    const title = text(item.title, "مشروع تصميم");
    document.title = title + " — Jad Ali Agha";
    const image = projectImage(item);
    const gallery = Array.isArray(item.gallery) ? item.gallery.map(safeURL).filter(Boolean) : [];
    const cover = image ? '<div class="project-cover"><img src="' + escapeHTML(image) + '" alt="' + escapeHTML(text(item.image_alt,title)) + '"></div>' : '<div class="project-cover"><div class="project-placeholder"><span>J.</span></div></div>';
    const facts = [
      ["CATEGORY", categoryName(item)],
      ["YEAR", text(String(item.year || ""),"—")],
      ["CLIENT", text(item.client,"—")],
      ["ROLE", text(item.role,"—")]
    ];
    root.innerHTML =
      '<div class="project-detail-head"><div><p class="eyebrow">SELECTED PROJECT / CASE STUDY</p><h1>' + escapeHTML(title) + '</h1></div><span class="project-detail-category">' + escapeHTML(categoryName(item)) + '</span></div>' +
      cover +
      '<div class="project-facts">' + facts.map(fact => '<div class="project-fact"><small>' + fact[0] + '</small><b>' + escapeHTML(fact[1]) + '</b></div>').join("") + '</div>' +
      '<div class="project-description"><h2>' + escapeHTML(text(item.summary,"عن المشروع")) + '</h2><p>' + escapeHTML(text(item.case_study,item.description)) + '</p></div>' +
      (gallery.length ? '<div class="project-gallery">' + gallery.map((url,i) => '<img src="' + escapeHTML(url) + '" alt="' + escapeHTML(title + " — صورة " + (i+1)) + '" loading="lazy">').join("") + '</div>' : "") +
      (safeURL(item.link) ? '<p><a class="button button-dark" href="' + escapeHTML(safeURL(item.link)) + '" target="_blank" rel="noopener noreferrer">زيارة المشروع ↗</a></p>' : "") +
      '<div class="project-back"><a class="text-link" href="works.html">← العودة إلى كل الأعمال</a></div>';
  }

  async function init() {
    setupNavigation();
    const [fallbackProfile, fallbackWorks, fallbackServices, liveContent] = await Promise.all([
      fetchJSON("content/profile.json", {}),
      fetchJSON("content/works.json", {works:[]}),
      fetchJSON("content/services.json", {services:[]}),
      fetchJSON("https://jad-portfolio-api.jad-designer.workers.dev/api/public/content", null)
    ]);
    const profile = liveContent && liveContent.ok ? liveContent.profile : fallbackProfile;
    const worksData = liveContent && liveContent.ok ? {works:liveContent.works || []} : fallbackWorks;
    const servicesData = liveContent && liveContent.ok ? liveContent.services : fallbackServices;
    applyProfile(profile || {});
    renderServices(servicesData || {services:[]});
    const works = Array.isArray(worksData.works) ? worksData.works : [];
    if (page === "home") renderProjects(works, $("#homeProjects"), 4, $("#homeFilters"), null, true);
    if (page === "works") renderProjects(works, $("#archiveProjects"), null, $("#archiveFilters"), $("#archiveCount"), false);
    if (page === "project") await renderProject(works);
    observeReveals();
  }
  document.addEventListener("DOMContentLoaded", init);
})();