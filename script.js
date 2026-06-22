/*
  إعدادات التواصل — تم استخدام الحسابات العامة فقط، ولم يتم إدراج أي كلمات مرور داخل الموقع.
*/
const CONTACT = {
  whatsapp: "971562776751",
  email: "samoray.solutions@gmail.com",
  instagram: "https://www.instagram.com/samoraysolutions",
  snapchat: "https://www.snapchat.com/add/samoraysolutions",
  tiktok: "https://www.tiktok.com/@samoraysolutions",
  x: "https://x.com/samoraysolution"
};

const $ = (s, c = document) => c.querySelector(s);
const $$ = (s, c = document) => [...c.querySelectorAll(s)];

window.addEventListener("load", () => {
  setTimeout(() => $("#preloader")?.classList.add("hide"), 620);
});

const whatsappURL = `https://wa.me/${CONTACT.whatsapp}?text=${encodeURIComponent("مرحبًا، أرغب بطلب استشارة من SAMORAY Business Solutions")}`;
const setHref = (selector, value) => { const el = $(selector); if (el) el.href = value; };
const setText = (selector, value) => { const el = $(selector); if (el) el.textContent = value; };
setHref("#whatsappLink", whatsappURL);
setHref("#floatingWhatsapp", whatsappURL);
setHref("#emailLink", `mailto:${CONTACT.email}`);
setHref("#instagramLink", CONTACT.instagram);
setHref("#snapchatLink", CONTACT.snapchat);
setHref("#tiktokLink", CONTACT.tiktok);
setHref("#xLink", CONTACT.x);
setText("#year", new Date().getFullYear());

const header = $("#header");
const progress = $("#scrollProgress");
const navToggle = $("#navToggle");
const mainNav = $("#mainNav");

function onScroll(){
  if (header) header.classList.toggle("scrolled", window.scrollY > 22);
  if (progress) {
    const h = document.documentElement.scrollHeight - innerHeight;
    progress.style.width = `${h > 0 ? (scrollY / h) * 100 : 0}%`;
  }
}
window.addEventListener("scroll", onScroll, { passive: true });
onScroll();

if (navToggle && mainNav) {
  navToggle.addEventListener("click", () => {
    const open = !mainNav.classList.contains("open");
    mainNav.classList.toggle("open", open);
    navToggle.setAttribute("aria-expanded", String(open));
    document.body.classList.toggle("nav-open", open);
  });
  $$('.main-nav a').forEach(a => a.addEventListener('click', () => {
    mainNav.classList.remove("open");
    navToggle.setAttribute("aria-expanded", "false");
    document.body.classList.remove("nav-open");
  }));
}

const revealObserver = new IntersectionObserver(entries => {
  entries.forEach(entry => {
    if (!entry.isIntersecting) return;
    const el = entry.target;
    el.style.transitionDelay = `${el.dataset.delay || 0}ms`;
    el.classList.add("visible");
    revealObserver.unobserve(el);
  });
}, { threshold: .12 });
$$('.reveal').forEach(el => revealObserver.observe(el));

const counterObserver = new IntersectionObserver(entries => {
  entries.forEach(entry => {
    if (!entry.isIntersecting) return;
    const el = entry.target;
    const target = Number(el.dataset.target || 0);
    const started = performance.now();
    const tick = now => {
      const p = Math.min(1, (now - started) / 1100);
      el.textContent = Math.floor(target * (1 - Math.pow(1 - p, 3))).toString().padStart(2, "0");
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    counterObserver.unobserve(el);
  });
}, { threshold: .7 });
$$('.counter').forEach(el => counterObserver.observe(el));

const cursorGlow = $("#cursorGlow");
window.addEventListener("pointermove", e => {
  if (!cursorGlow) return;
  cursorGlow.style.left = `${e.clientX}px`;
  cursorGlow.style.top = `${e.clientY}px`;
});

$$('.magnetic').forEach(btn => {
  btn.addEventListener('pointermove', e => {
    if (innerWidth < 800) return;
    const r = btn.getBoundingClientRect();
    btn.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * .13}px, ${(e.clientY - r.top - r.height / 2) * .13}px)`;
  });
  btn.addEventListener('pointerleave', () => btn.style.transform = '');
});

$$('.tilt').forEach(card => {
  card.addEventListener('pointermove', e => {
    if (innerWidth < 800) return;
    const r = card.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - .5;
    const y = (e.clientY - r.top) / r.height - .5;
    card.style.transform = `perspective(900px) rotateY(${x * 5}deg) rotateX(${y * -5}deg) translateY(-4px)`;
  });
  card.addEventListener('pointerleave', () => card.style.transform = '');
});

window.addEventListener('pointermove', e => {
  if (innerWidth < 800) return;
  const x = e.clientX - innerWidth / 2;
  const y = e.clientY - innerHeight / 2;
  $$('.parallax').forEach(el => {
    const speed = Number(el.dataset.speed || 0);
    el.style.translate = `${x * speed}px ${y * speed}px`;
  });
});

const canvas = $('#particles');
const ctx = canvas ? canvas.getContext('2d') : null;
let dots = [], w = 0, h = 0, dpr = Math.min(2, devicePixelRatio || 1);
function resize(){
  w = innerWidth; h = innerHeight;
  if (!canvas || !ctx) return;
  canvas.width = w * dpr; canvas.height = h * dpr;
  canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
  ctx.setTransform(dpr,0,0,dpr,0,0);
  dots = Array.from({length: Math.min(90, Math.floor(w / 16))}, () => ({
    x:Math.random()*w,
    y:Math.random()*h,
    r:Math.random()*1.35+.25,
    vx:(Math.random()-.5)*.16,
    vy:(Math.random()-.5)*.16,
    a:Math.random()*.35+.08
  }));
}
function draw(){
  if (!ctx) return;
  ctx.clearRect(0,0,w,h);
  dots.forEach(d => {
    d.x+=d.vx; d.y+=d.vy;
    if(d.x<0)d.x=w;if(d.x>w)d.x=0;if(d.y<0)d.y=h;if(d.y>h)d.y=0;
    ctx.beginPath();
    ctx.fillStyle=`rgba(216,170,75,${d.a})`;
    ctx.arc(d.x,d.y,d.r,0,Math.PI*2);
    ctx.fill();
  });
  requestAnimationFrame(draw);
}
window.addEventListener('resize',resize); resize(); draw();
