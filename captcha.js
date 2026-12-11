(function (global) {
  'use strict';

  const rand = (min, max) => Math.random() * (max - min) + min;
  const randInt = (min, max) => Math.floor(rand(min, max + 1));

  /* ============================================================
   * 几何形状生成器
   * ============================================================ */
  const SHAPES = ['circle', 'triangle', 'star', 'hexagon', 'diamond'];
  function makeShapePath(ctx, type, x, y, size) {
    const cx = x + size / 2, cy = y + size / 2, r = size / 2;
    ctx.beginPath();
    switch (type) {
      case 'circle': ctx.arc(cx, cy, r, 0, Math.PI * 2); break;
      case 'triangle': {
        const h = size * Math.sqrt(3) / 2, topY = y + (size - h) / 2;
        ctx.moveTo(cx, topY); ctx.lineTo(x + size, topY + h); ctx.lineTo(x, topY + h); ctx.closePath(); break;
      }
      case 'star': {
        const spikes = 5, outerR = r, innerR = r * 0.42;
        for (let i = 0; i < spikes * 2; i++) {
          const radius = i % 2 === 0 ? outerR : innerR;
          const angle = (Math.PI / spikes) * i - Math.PI / 2;
          const px = cx + Math.cos(angle) * radius, py = cy + Math.sin(angle) * radius;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath(); break;
      }
      case 'hexagon': {
        for (let i = 0; i < 6; i++) {
          const angle = (Math.PI / 3) * i - Math.PI / 2;
          const px = cx + Math.cos(angle) * r, py = cy + Math.sin(angle) * r;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath(); break;
      }
      case 'diamond': {
        const inset = 2;
        ctx.moveTo(cx, y + inset); ctx.lineTo(x + size - inset, cy);
        ctx.lineTo(cx, y + size - inset); ctx.lineTo(x + inset, cy); ctx.closePath(); break;
      }
    }
  }

  /* ============================================================
   * 滑动模块类
   * ============================================================ */
  class SlideModule {
    constructor(root) {
      this.root = root;
      this.bgCanvas = root.querySelector('#captcha-bgCanvas');
      this.pieceCanvas = root.querySelector('#captcha-pieceCanvas');
      this.stage = root.querySelector('#captcha-slideStage');
      this.track = root.querySelector('#captcha-slideTrack');
      this.thumb = root.querySelector('#captcha-slideThumb');
      this.fill = root.querySelector('#captcha-slideFill');
      this.hint = root.querySelector('#captcha-slideHint');
      this.resultEl = root.querySelector('#captcha-slideResult');
      this.PIECE_SIZE = 44;
      this.TOLERANCE = 10;

      // 拖动弹射参数：滑动中随机向前弹出一小段并回弹
      // 滑块与图形可不同步：弹射随机只作用于其中之一，或两者不同幅度
      this.KICK_MIN = 18;        // 最小弹出距离(px)
      this.KICK_MAX = 46;        // 最大弹出距离(px)
      this.KICK_CHANCE = 0.02;   // 每次 pointermove 触发概率
      this.KICK_COOLDOWN = 850;  // 两次弹射最小间隔(ms)
      this.KICK_BOTH_CHANCE = 0.25; // 两者同时弹但幅度不同的概率

      // 回弹（弹簧阻尼）参数：决定"冲出去再弹回来"的手感
      this.SPRING_DAMPING = 2.6;      // 阻尼越小，回弹越明显、越久
      this.SPRING_CYCLES = 1.0;       // 振荡周期数(1=回弹一次, 1.5=回弹两次)
      this.SPRING_BOOST = 1.55;       // 前冲峰值放大系数
      this.SPRING_DURATION_MIN = 420; // 弹簧动画最短时长(ms)
      this.SPRING_DURATION_MAX = 620; // 弹簧动画最长时长(ms)

      this.state = null;
      this._kickRaf = null;

      this.bindEvents();
    }

    bindEvents() {
      this.thumb.addEventListener('pointerdown', this.onStart.bind(this));
      global.addEventListener('pointermove', this.onMove.bind(this));
      global.addEventListener('pointerup', this.onEnd.bind(this));
      global.addEventListener('pointercancel', this.onEnd.bind(this));
    }

    getMaxDx() {
      const thumbW = this.thumb.offsetWidth || 36;
      const trackW = this.track.offsetWidth;
      return Math.max(0, trackW - thumbW - 8);
    }

    drawScene() {
      const W = this.stage.clientWidth;
      const H = this.stage.clientHeight;
      if (!W || !H) return;

      const dpr = window.devicePixelRatio || 1;
      this.bgCanvas.width = W * dpr;
      this.bgCanvas.height = H * dpr;

      const ctx = this.bgCanvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const hue = randInt(180, 260);
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, `hsl(${hue}, 55%, 62%)`);
      grad.addColorStop(1, `hsl(${hue + 40}, 50%, 38%)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      for (let i = 0; i < 4; i++) {
        const s = randInt(20, 40);
        const x = randInt(0, W - s), y = randInt(0, H - s);
        makeShapePath(ctx, SHAPES[randInt(0, SHAPES.length - 1)], x, y, s);
        ctx.fillStyle = `hsla(${randInt(0, 360)}, 70%, 62%, 0.15)`;
        ctx.fill();
      }

      const maxDx = this.getMaxDx();
      const maxGapX = Math.max(60, maxDx - 10); 
      const gapX = randInt(50, maxGapX);
      const gapY = randInt(15, H - this.PIECE_SIZE - 15);
      const shapeType = SHAPES[randInt(0, SHAPES.length - 1)];

      this.state.gapX = gapX;
      this.state.gapY = gapY;

      this.pieceCanvas.width = this.PIECE_SIZE * dpr;
      this.pieceCanvas.height = this.PIECE_SIZE * dpr;
      const pCtx = this.pieceCanvas.getContext('2d');
      pCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      pCtx.clearRect(0, 0, this.PIECE_SIZE, this.PIECE_SIZE);

      pCtx.save();
      makeShapePath(pCtx, shapeType, 0, 0, this.PIECE_SIZE);
      pCtx.clip();
      pCtx.drawImage(
        this.bgCanvas, 
        gapX * dpr, gapY * dpr, this.PIECE_SIZE * dpr, this.PIECE_SIZE * dpr, 
        0, 0, this.PIECE_SIZE, this.PIECE_SIZE
      );
      pCtx.restore();
      
      makeShapePath(pCtx, shapeType, 0, 0, this.PIECE_SIZE);
      pCtx.strokeStyle = 'rgba(255,255,255,.9)';
      pCtx.lineWidth = 1.5;
      pCtx.stroke();

      ctx.save();
      makeShapePath(ctx, shapeType, gapX, gapY, this.PIECE_SIZE);
      ctx.fillStyle = 'rgba(0,0,0,.4)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.6)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();

      this.pieceCanvas.style.transform = `translate(0px, ${gapY}px)`;
    }

    reset() {
      this.state = {
        dragging: false, locked: false,
        startX: 0, baseDx: 0, currentDx: 0,
        gapX: 0, gapY: 0,
        kickThumb: 0, kickPiece: 0, lastKickAt: 0
      };
      if (this._kickRaf) {
        cancelAnimationFrame(this._kickRaf);
        this._kickRaf = null;
      }
      
      this.resultEl.textContent = '';
      this.resultEl.className = 'captcha-slide-result';
      this.thumb.classList.remove('done');
      this.thumb.textContent = '→';
      this.thumb.style.transition = '';
      this.thumb.style.transform = 'translateX(0)';
      this.fill.style.width = '0';
      this.hint.style.opacity = '1';
      this.pieceCanvas.style.transition = '';
      
      requestAnimationFrame(() => this.drawScene());
    }

    // 渲染：滑块与图形各自使用独立弹射偏移，允许不同步
    renderPosition() {
      const s = this.state;
      if (!s) return;
      const maxDx = this.getMaxDx();
      const pieceDx = Math.max(0, Math.min(maxDx, s.baseDx + s.kickPiece));
      const thumbDx = Math.max(0, Math.min(maxDx, s.baseDx + s.kickThumb));

      this.pieceCanvas.style.transform = `translate(${pieceDx}px, ${s.gapY}px)`;
      this.thumb.style.transform = `translateX(${thumbDx}px)`;
      this.fill.style.width = (4 + thumbDx + 18) + 'px';
      s.currentDx = s.baseDx; // 判定始终按真实拖动位置
    }

    // 触发弹射：随机只弹滑块、只弹图形，或两者以不同幅度弹，造成视觉错位
    kick() {
      const s = this.state;
      if (!s || !s.dragging || s.locked) return;

      const now = performance.now();
      if (now - s.lastKickAt < this.KICK_COOLDOWN) return;
      s.lastKickAt = now;

      const basePower = rand(this.KICK_MIN, this.KICK_MAX);
      let thumbPower = 0, piecePower = 0;
      const r = Math.random();
      if (r < this.KICK_BOTH_CHANCE) {
        // 两者都弹，但幅度不同
        thumbPower = basePower;
        piecePower = basePower * rand(0.35, 0.75);
      } else if (r < this.KICK_BOTH_CHANCE + (1 - this.KICK_BOTH_CHANCE) / 2) {
        thumbPower = basePower; // 只弹滑块
      } else {
        piecePower = basePower; // 只弹图形
      }

      const duration = randInt(this.SPRING_DURATION_MIN, this.SPRING_DURATION_MAX);
      const start = performance.now();

      if (this._kickRaf) cancelAnimationFrame(this._kickRaf);

      const tick = () => {
        if (!this.state || this.state !== s || !s.dragging || s.locked) {
          s.kickThumb = 0;
          s.kickPiece = 0;
          this._kickRaf = null;
          return;
        }
        const t = Math.min(1, (performance.now() - start) / duration);
        // 欠阻尼弹簧：先向前冲出，再明显回弹（反向）一下，最后收敛归零
        // sin 决定振荡相位，exp 决定能量衰减；阻尼越小回弹越明显
        const wave = Math.sin(t * Math.PI * 2 * this.SPRING_CYCLES)
          * Math.exp(-this.SPRING_DAMPING * t)
          * this.SPRING_BOOST;
        s.kickThumb = thumbPower * wave;
        s.kickPiece = piecePower * wave;
        this.renderPosition();

        if (t < 1) {
          this._kickRaf = requestAnimationFrame(tick);
        } else {
          s.kickThumb = 0;
          s.kickPiece = 0;
          this._kickRaf = null;
          this.renderPosition();
        }
      };
      this._kickRaf = requestAnimationFrame(tick);
    }

    onStart(e) {
      if (!this.state || this.state.locked) return;
      e.preventDefault();
      this.state.dragging = true;
      this.state.startX = e.clientX;
      this.state.baseDx = this.state.currentDx;
      this.state.kickThumb = 0;
      this.state.kickPiece = 0;
    }

    onMove(e) {
      if (!this.state || !this.state.dragging) return;

      const s = this.state;
      s.baseDx = Math.max(0, Math.min(this.getMaxDx(), s.baseDx + (e.clientX - s.startX)));
      s.startX = e.clientX;
      this.renderPosition();
      this.hint.style.opacity = '0';

      // 滑动中随机向前弹一下
      if (Math.random() < this.KICK_CHANCE) this.kick();
    }

    onEnd() {
      if (!this.state || !this.state.dragging) return;
      this.state.dragging = false;

      // 停止弹射动画，按真实拖动位置判定，避免瞬间弹射造成误判
      if (this._kickRaf) {
        cancelAnimationFrame(this._kickRaf);
        this._kickRaf = null;
      }
      this.state.kickThumb = 0;
      this.state.kickPiece = 0;
      this.state.currentDx = this.state.baseDx;

      const offset = Math.abs(this.state.currentDx - this.state.gapX);

      if (offset <= this.TOLERANCE) {
        this.state.locked = true;
        const ease = 'cubic-bezier(0.34, 1.7, 0.5, 1)'; // 归位时明显回弹一下
        
        this.thumb.style.transition = `transform 0.5s ${ease}`;
        this.pieceCanvas.style.transition = `transform 0.5s ${ease}`;
        
        this.thumb.style.transform = `translateX(${this.state.gapX}px)`;
        this.fill.style.width = (4 + this.state.gapX + 18) + 'px';
        this.pieceCanvas.style.transform = `translate(${this.state.gapX}px, ${this.state.gapY}px)`;

        this.thumb.classList.add('done');
        this.thumb.textContent = '✓';
        this.resultEl.textContent = '验证通过';
        this.resultEl.className = 'captcha-slide-result ok';
        this.hint.style.opacity = '0';

        if (typeof this.onSuccess === 'function') this.onSuccess();
      } else {
        this.state.locked = true;
        this.resultEl.textContent = '位置偏差过大，请重试';
        this.resultEl.className = 'captcha-slide-result fail';

        const ease = 'cubic-bezier(0.34, 1.2, 0.64, 1)';
        this.thumb.style.transition = `transform 0.3s ${ease}`;
        this.pieceCanvas.style.transition = `transform 0.3s ${ease}`;
        this.thumb.style.transform = 'translateX(0)';
        this.fill.style.width = '0';
        this.pieceCanvas.style.transform = `translate(0px, ${this.state.gapY}px)`;

        setTimeout(() => { if (this.state && this.state.locked) this.reset(); }, 800);
      }
    }
  }

  /* ============================================================
   * 主控类 (Captcha)
   * ============================================================ */
  class Captcha {
    constructor(options = {}) {
      this.options = options;
      this.onSuccess = options.onSuccess || function(){};
      this.onClose = options.onClose || function(){};
      this.isVerified = false;

      this.initDOM();
      this.initModules();
    }

    initDOM() {
      // 1. 处理外部触发按钮
      if (typeof this.options.trigger === 'string') {
        this.triggerBtn = document.querySelector(this.options.trigger);
      } else if (this.options.trigger instanceof HTMLElement) {
        this.triggerBtn = this.options.trigger;
      } else {
        const btn = document.createElement('button');
        btn.className = 'captcha-verify-btn';
        btn.textContent = '点击验证';
        document.body.appendChild(btn);
        this.triggerBtn = btn;
      }
      
      this.triggerBtn.classList.add('captcha-verify-btn');

      // 2. 动态插入弹窗 HTML
      this.mask = document.createElement('div');
      this.mask.className = 'captcha-modal-mask';
      this.mask.innerHTML = `
        <div class="captcha-modal">
          <button class="captcha-close" aria-label="关闭">&times;</button>
          <h3>请完成安全验证</h3>

          <div class="captcha-slide-wrap">
            <div class="captcha-slide-stage" id="captcha-slideStage">
              <canvas id="captcha-bgCanvas"></canvas>
              <canvas id="captcha-pieceCanvas"></canvas>
            </div>
            <div class="captcha-slide-track" id="captcha-slideTrack">
              <div class="captcha-slide-fill" id="captcha-slideFill"></div>
              <div class="captcha-slide-thumb" id="captcha-slideThumb">→</div>
              <span class="captcha-slide-hint" id="captcha-slideHint">拖动滑块，将图形对齐缺口</span>
            </div>
          </div>
          <div class="captcha-slide-result" id="captcha-slideResult"></div>
        </div>
      `;
      document.body.appendChild(this.mask);

      // 3. 缓存节点
      this.modal = this.mask.querySelector('.captcha-modal');
      this.closeBtn = this.mask.querySelector('.captcha-close');

      // 4. 绑定基础事件
      this.triggerBtn.addEventListener('click', () => this.open());
      this.closeBtn.addEventListener('click', () => this.close());
      this.mask.addEventListener('click', e => {
        if (e.target === this.mask) this.close();
      });
    }

    initModules() {
      this.slideModule = new SlideModule(this.mask);

      this.slideModule.onSuccess = () => {
        if (this.isVerified) return;
        this.isVerified = true;
        
        this.triggerBtn.classList.add('verified');
        this.triggerBtn.textContent = '✓ 验证通过';
        
        setTimeout(() => this.close(), 1000);
        this.onSuccess({ type: 'slide' });
      };
    }

    open(anchorEl) {
      // 先以不可见状态显示，测量弹窗最终位置
      this.modal.style.animation = 'none';
      this.modal.style.opacity = '0';
      this.modal.style.transform = 'none';
      this.mask.classList.add('show');
      void this.modal.offsetWidth;

      // 计算按钮中心相对弹窗左上角的偏移，作为展开起点（真正的按钮屏幕位置）
      // 允许外部传入 anchor（如发布按钮），避免隐藏触发器导致原点点落在 (0,0)
      const anchor = anchorEl || this.triggerBtn;
      const btnRect = anchor.getBoundingClientRect();
      const modalRect = this.modal.getBoundingClientRect();
      const fromX = btnRect.left + btnRect.width / 2 - modalRect.left;
      const fromY = btnRect.top + btnRect.height / 2 - modalRect.top;

      this.modal.style.setProperty('--from-x', `${fromX}px`);
      this.modal.style.setProperty('--from-y', `${fromY}px`);
      this.modal.style.opacity = '';
      this.modal.style.transform = '';
      void this.modal.offsetWidth;

      // 从按钮位置向四周展开，带轻微弹性
      this.modal.style.animation = 'captcha-expand 0.46s cubic-bezier(0.22, 1.2, 0.36, 1) forwards';

      // 重置状态
      this.slideModule.reset();
      this.isVerified = false;
    }

    close() {
      const verified = this.isVerified;
      this.mask.classList.remove('show');
      // 未通过验证就关闭（如点击空白处）→ 通知外部取消待发布任务
      if (!verified) this.onClose();
      setTimeout(() => {
        this.triggerBtn.classList.remove('verified');
        this.triggerBtn.textContent = '点击验证';
      }, 300);
    }
  }

  // 暴露到全局
  global.Captcha = Captcha;

})(window);