import React, { Component } from "react";
import "./App.css";
import * as d3 from "d3";

// Parse translateX from 'translate(x, y)'
function currentCenterXFromTransform(node) {
  const tr = node.getAttribute("transform");
  if (!tr) return undefined;
  const m = /translate\(\s*([-\d.]+)/.exec(tr);
  return m ? parseFloat(m[1]) : undefined;
}

class App extends Component {
  constructor(props) {
    super(props);
    this.state = {
      inputText: "",
      // cumulative frequency store (plain object: {word: count})
      freqTotals: {},
      wordFrequency: [] // cached entries array for rendering
    };
  }

  componentDidMount() { this.renderChart(); }
  componentDidUpdate() { this.renderChart(); }

  getWordFrequencyFromText = (text) => {
    const stopWords = new Set([
      "the","and","a","an","in","on","at","for","with","about","as","by","to","of","from",
      "that","which","who","whom","this","these","those","it","its","they","their","them",
      "we","our","ours","you","your","yours","he","him","his","she","her","hers","us",
      "was","were","is","am","are","be","been","being","have","has","had","having","do",
      "does","did","doing","if","each","how","what","without","through","over","under",
      "above","below","between","among","during","before","after","until","while","off",
      "out","into","against","amongst","throughout","despite","towards","upon"
    ]);

    const words = text
      .toLowerCase()
      .replace(/[.,/#!$%^&*;:{}=_`~()"]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .split(" ");

    const counts = {};
    for (const w of words) {
      if (!w || stopWords.has(w)) continue;
      counts[w] = (counts[w] || 0) + 1;
    }
    return Object.entries(counts); // [ [word, count], ... ]
  };

  // Merge new counts into cumulative totals
  mergeIntoTotals = (totalsObj, newEntries) => {
    const out = { ...totalsObj };
    for (const [w, c] of newEntries) out[w] = (out[w] || 0) + c;
    return out;
  };

  handleInputChange = (e) => this.setState({ inputText: e.target.value });

  handleGenerate = () => {
    const newEntries = this.getWordFrequencyFromText(this.state.inputText);
    const mergedTotals = this.mergeIntoTotals(this.state.freqTotals, newEntries);
    this.setState({
      freqTotals: mergedTotals,
      wordFrequency: Object.entries(mergedTotals) // keep as entries array
    });
  };

  renderChart() {
    const width = 1000, height = 360;
    const svg = d3.select(".svg_parent").attr("width", width).attr("height", height);

    // take top-5 from *cumulative* totals
    const top = (this.state.wordFrequency || [])
      .slice()
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([word, count]) => ({ word, count }));

    if (top.length === 0) {
      svg.selectAll("*").remove();
      return;
    }

    // scales
    const counts = top.map(d => d.count);
    const minC = d3.min(counts) || 0;
    const maxC = d3.max(counts) || 1;

    const fontScale = d3.scaleLinear()
      .domain([minC, maxC])
      .range([22, 120]);

    const xScale = d3.scaleLinear()
      .domain([0, Math.max(1, top.length - 1)])
      .range([100, width - 100]);

    const centerY = height / 2;
    const gap = 20;
    const margin = { left: 40, right: 40 };

    // canvas for measuring Times New Roman widths
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");

    // initial layout
    let layout = top.map((d, i) => {
      const fs = fontScale(d.count);
      ctx.font = `${fs}px "Times New Roman", serif`;
      const w = Math.ceil(ctx.measureText(d.word).width);
      return { ...d, fontSize: fs, measured: w, centerX: xScale(i) };
    });

    // clamp edges
    layout = layout.map(item => {
      const half = item.measured / 2;
      let cx = item.centerX;
      cx = Math.max(margin.left + half, Math.min(width - margin.right - half, cx));
      return { ...item, centerX: cx };
    });

    // resolve collisions left->right
    layout.sort((a, b) => a.centerX - b.centerX);
    for (let i = 1; i < layout.length; i++) {
      const prev = layout[i - 1];
      const curr = layout[i];
      const prevRight = prev.centerX + prev.measured / 2;
      const needLeft = prevRight + gap;
      const currLeft = curr.centerX - curr.measured / 2;
      if (currLeft < needLeft) {
        const shift = needLeft - currLeft;
        layout[i] = { ...curr, centerX: curr.centerX + shift };
      }
    }

    // if overflow right, compress sizes proportionally and redo once
    const last = layout[layout.length - 1];
    const lastRight = last.centerX + last.measured / 2;
    const maxRight = width - margin.right;
    if (lastRight > maxRight) {
      const contentLeft = layout[0].centerX - layout[0].measured / 2;
      const contentWidth = lastRight - contentLeft + gap;
      const available = width - margin.left - margin.right;
      const compress = Math.max(0.7, Math.min(1, available / contentWidth));
      layout = layout.map((d, i) => {
        const fs = Math.max(12, d.fontSize * compress);
        ctx.font = `${fs}px "Times New Roman", serif`;
        const w = Math.ceil(ctx.measureText(d.word).width);
        return { ...d, fontSize: fs, measured: w, centerX: xScale(i) };
      });
      // clamp + collisions again
      layout = layout.map(item => {
        const half = item.measured / 2;
        let cx = item.centerX;
        cx = Math.max(margin.left + half, Math.min(width - margin.right - half, cx));
        return { ...item, centerX: cx };
      });
      layout.sort((a, b) => a.centerX - b.centerX);
      for (let i = 1; i < layout.length; i++) {
        const prev = layout[i - 1];
        const curr = layout[i];
        const prevRight2 = prev.centerX + prev.measured / 2;
        const needLeft2 = prevRight2 + gap;
        const currLeft2 = curr.centerX - curr.measured / 2;
        if (currLeft2 < needLeft2) {
          const shift = needLeft2 - currLeft2;
          layout[i] = { ...curr, centerX: curr.centerX + shift };
        }
      }
    }

    // ----- D3 JOIN -----
    const texts = svg.selectAll("text").data(layout, d => d.word);

    // EXIT: fade out non-top-5 words so only 5 remain
    texts.exit()
      .interrupt()
      .transition()
      .duration(400)
      .attr("opacity", 0)
      .remove();

    // ENTER: animate font-size only
    const enter = texts.enter()
      .append("text")
      .attr("text-anchor", "middle")
      .attr("fill", "black")
      .attr("opacity", 0)
      .style("font-family", '"Times New Roman", serif')
      .style("font-weight", 400)
      .style("font-size", "4px")
      .text(d => d.word)
      .attr("transform", d => `translate(${d.centerX}, ${centerY})`);

    enter.transition()
      .delay(350)
      .duration(700)
      .styleTween("font-size", function(d){
        const i = d3.interpolateNumber(4, d.fontSize);
        return t => `${i(t)}px`;
      })
      .attr("opacity", 1)
      .on("end", function(_, d){
        d3.select(this).attr("data-center-x", d.centerX);
      });

    // UPDATE: smooth morph for shared words
    texts
      .interrupt()
      .transition()
      .delay(100)
      .duration(700)
      .tween("move-and-resize", function(d) {
        const el = d3.select(this);
        const liveX = currentCenterXFromTransform(this) ??
          parseFloat(el.attr("data-center-x"));
        const prevCenter = Number.isFinite(liveX) ? liveX : d.centerX;
        const prevFont = parseFloat(el.style("font-size")) || d.fontSize;

        const ic = d3.interpolateNumber(prevCenter, d.centerX);
        const isz = d3.interpolateNumber(prevFont, d.fontSize);

        return function(t){
          const cx = ic(t);
          el.attr("transform", `translate(${cx}, ${centerY})`)
            .style("font-size", `${isz(t)}px`)
            .attr("opacity", 1);
        };
      })
      .on("end", function(_, d){
        d3.select(this).attr("data-center-x", d.centerX);
      });

    texts.order(); // maintain DOM order with data order
  }

  render() {
    return (
      <div className="parent">
        <div className="child1" style={{ width: 1000 }}>
          <textarea
            value={this.state.inputText}
            onChange={this.handleInputChange}
            placeholder="Paste text here..."
            style={{ height: 150, width: 1000 }}
          />
          <button
            type="button"
            style={{ marginTop: 10, height: 40, width: 1000 }}
            onClick={this.handleGenerate}
          >
            Generate WordCloud
          </button>
        </div>

        <div className="child2">
          <svg className="svg_parent"></svg>
        </div>
      </div>
    );
  }
}

export default App;
