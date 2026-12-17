const path = require("path");

class Animal {}
class Dog extends Animal {
  bark() {
    return path.join("a", "b");
  }
}

module.exports = { Dog };
