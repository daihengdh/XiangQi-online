/* pool-ui.js — 桌球渲染与交互（scene-pool 全部逻辑；pool-phys/rules/ai 无 DOM，本文件独占 UI） */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);

  function showScene(name) {
    document.querySelectorAll('.scene').forEach(s => s.classList.remove('active'));
    $(name).classList.add('active');
  }

  function enter(firstPlayer, level) {
    showScene('scene-pool');
    $('game-switch').value = 'pool';
    // Task 9+ 填充：初始化球局、渲染循环、事件绑定
  }

  function leave() {
    // Task 12 填充：停渲染循环、重置状态
    showScene('scene-lobby');
  }

  /* ---------- 大厅卡片与开局弹窗（照 app.js dialog-pve 的 .overlay 开关写法） ---------- */
  const SFX = window.SFX;
  $('card-pool-pve').onclick = () => { SFX.S.click(); $('dialog-pool').classList.add('show'); };
  $('pool-cancel').onclick = () => $('dialog-pool').classList.remove('show');
  $('pool-start').onclick = () => {
    SFX.S.click();
    $('dialog-pool').classList.remove('show');
    const sel = $('pool-first').value;
    const first = sel === 'random' ? (Math.random() < .5 ? 'player' : 'ai') : sel;
    enter(first, +$('pool-level').value);
  };

  window.PoolUI = { enter, leave };
})();
