// Restrict strategy lookup and numerical solving to a review request.
// Load the same pure modules that the app uses to replay a hand.
'use strict';
importScripts('free-play-engine.js', 'free-play-flop-data.js', 'free-play-flop-reference.js', 'free-play-river-reference.js', 'free-play-postflop.js', 'free-play-review.js');
self.onmessage = ({data}) => {
  try {
    const reports = data.hands.map(row => {
      const completed = FreeEngine.replay(row.initial, row.actions);
      return FreePlayReview.hand(completed, {rfiTable: data.rfiTable});
    });
    self.postMessage({reports});
  } catch (error) {
    self.postMessage({error: error.message || '分析を計算できませんでした。'});
  }
};
