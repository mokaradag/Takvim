// Test ortamı için next/image yerine geçen sade <img> bileşeni. Node, Next'in
// CommonJS paketindeki varsayılan dışa aktarımı derleyicinin yaptığı gibi
// açmaz; istemci bileşeni sınamaları yalnız bu davranışa ihtiyaç duyar.
import React from 'react';

export default React.forwardRef(function Image({ src, alt, width, height, className, onError, draggable }, ref) {
  return React.createElement('img', { src, alt, width, height, className, onError, draggable, ref });
});
