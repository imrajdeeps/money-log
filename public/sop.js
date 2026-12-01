// The guide's search (hides what does not hold every word typed) and the button that hides its pictures. Without it the page is still complete.
(function () {
  var box = document.getElementById('find');
  var none = document.getElementById('none');
  var nav = document.querySelector('nav');
  var parts = Array.prototype.slice.call(document.querySelectorAll('section.part'));
  function find() {
    var words = box.value.toLowerCase().split(/\s+/).filter(Boolean);
    var any = false;
    parts.forEach(function (part) {
      var name = part.querySelector('h2').textContent.toLowerCase();
      var shown = 0;
      part.querySelectorAll('article').forEach(function (a) {
        var text = name + ' ' + a.textContent.toLowerCase();
        a.hidden = !words.every(function (w) { return text.indexOf(w) >= 0; });
        if (!a.hidden) shown++;
      });
      part.hidden = shown === 0;
      if (shown > 0) any = true;
    });
    none.hidden = any;
    nav.hidden = words.length > 0;
  }
  // the pictures can be hidden, for a quick read
  var toggle = document.getElementById('pictures');
  toggle.hidden = false;
  toggle.addEventListener('click', function () {
    var words = document.body.classList.toggle('words');
    toggle.textContent = words ? 'Show pictures' : 'Hide pictures';
  });
  box.addEventListener('input', find);
  find();
})();
